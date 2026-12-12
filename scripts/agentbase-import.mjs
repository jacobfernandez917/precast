#!/usr/bin/env node
/**
 * agentbase-import — put this project's agents on AgentBase from the terminal.
 *
 *   pnpm agentbase:import                       # sign in, import, publish, subscribe
 *   pnpm agentbase:import --status              # where the import stands; changes nothing
 *   pnpm agentbase:import --variables="My Project" --model=<slug> --mcp-listings=<id,id>
 *   pnpm agentbase:import --create-variables=<namespace> --variable-keys=DATABASE_URL
 *   pnpm agentbase:import --github-installations
 *   pnpm agentbase:import --github-repos --github-installation=<id>
 *   pnpm agentbase:import --mcp-access | --deployments | --runtime=running|stopped
 *   pnpm agentbase:import --org=<slug> --application=<slug> --scope=organization
 *   pnpm agentbase:import --acknowledge-sharing # after reading what subscribers would share
 *
 * It does through AgentBase's own MCP tools what the Studio walkthrough does by hand: import
 * the pushed repository (or build its new version when it is already imported), wait for the
 * build, publish each agent inside your organization, and subscribe this project's Application.
 *
 * You sign in as yourself, in the browser, each time: AgentBase accepts these tools from a
 * person only, never from the Application's client secret. The token lives in this process and
 * is never written anywhere. Import calls only name the Variables namespace (`--variables`).
 * An explicit --create-variables command can send selected .env values directly to the
 * AgentBase Variables API; they never go through an MCP tool call.
 *
 * Nothing here is a new permission: AgentBase checks the same role Studio's import page does.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isPlaceholder } from './connect-agentbase.mjs';
import { parseEnvFile } from './provision-db.mjs';

export const SIGN_IN_CLIENT = 'agentbase-mcp';
export const CALLBACK_PORT = 33418;
const CALLBACK = `http://localhost:${CALLBACK_PORT}/callback`;

/** A failure with the sentence to show and what to do about it. */
export class ImportError extends Error {
  constructor(message, hint, exitCode = 1) {
    super(message);
    this.hint = hint;
    this.exitCode = exitCode;
  }
}

export function parseFlags(argv) {
  const out = {};
  for (const arg of argv) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(arg);
    if (m) out[m[1]] = m[2] ?? true;
  }
  return out;
}

/** The https clone URL AgentBase can fetch, from whatever form `git remote` holds. */
export function httpsRepoUrl(remote) {
  const url = String(remote ?? '').trim();
  const ssh = /^(?:ssh:\/\/)?git@([^:/]+)[:/](.+?)(?:\.git)?\/?$/.exec(url);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  if (/^https:\/\//i.test(url)) {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    return u
      .toString()
      .replace(/\.git\/?$/, '')
      .replace(/\/$/, '');
  }
  return null;
}

/** Keycloak's sign-in page for the same realm the token URL belongs to. */
export function authorizeUrlFrom(tokenUrl) {
  if (!/\/protocol\/openid-connect\/token\/?$/.test(tokenUrl ?? '')) return null;
  return tokenUrl.replace(/\/token\/?$/, '/auth');
}

export function pkcePair(verifier = randomBytes(32).toString('base64url')) {
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function signInUrl({ authorizeUrl, challenge, state, clientId = SIGN_IN_CLIENT }) {
  const u = new URL(authorizeUrl);
  u.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: CALLBACK,
    scope: 'openid',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  }).toString();
  return u.toString();
}

/** One MCP tool call. Returns the tool's own JSON and whether the tool called it an error. */
export async function callTool({
  apiUrl,
  token,
  name,
  args = {},
  org = /** @type {string | undefined} */ (undefined),
  fetch = globalThis.fetch,
}) {
  const api = apiUrl.replace(/\/+$/, '');
  let res;
  try {
    res = await fetch(`${api}/mcp`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json',
        ...(org ? { 'x-org-id': org } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
  } catch (err) {
    throw new ImportError(
      `Could not reach AgentBase at ${api} (${err?.cause?.code ?? err?.message ?? 'no response'}).`,
      'Check AGENTBASE_URL in .env and that you are online.',
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new ImportError(
      `AgentBase refused the sign-in (HTTP ${res.status}).`,
      'Sign in again. If it keeps happening, AGENTBASE_URL and AGENTBASE_TOKEN_URL may belong to different AgentBase installations.',
    );
  }
  const body = await res.json().catch(() => ({}));
  if (body?.error) {
    throw new ImportError(
      `AgentBase does not know ${name} (${body.error.message ?? 'unknown tool'}).`,
      'This AgentBase is older than the import tools. Use the Studio import instead (the deploy walkthrough).',
    );
  }
  let payload;
  try {
    payload = JSON.parse(body?.result?.content?.[0]?.text ?? '{}');
  } catch {
    payload = {};
  }
  return { isError: body?.result?.isError === true, body: payload };
}

/** Create a dedicated Variables namespace using the same write-only API as Studio. */
export async function createVariables({
  apiUrl,
  token,
  organizationId,
  name,
  environment,
  values,
  fetch = globalThis.fetch,
}) {
  const url = new URL(apiUrl);
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  ) {
    throw new ImportError(
      'A secure AgentBase URL is required to send variable values.',
      'Check AGENTBASE_URL in .env.',
    );
  }
  const vars = Object.entries(values).map(([key, value]) => ({
    name: key,
    value,
    environment,
    isSecret: true,
    scope: 'both',
  }));
  let response;
  try {
    response = await fetch(`${url.href.replace(/\/+$/, '')}/env-groups`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${token}`,
        'x-org-id': organizationId,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({ name, environments: [environment], vars }),
    });
  } catch {
    throw new ImportError(
      'Could not reach the AgentBase Variables API.',
      'Check the connected AgentBase URL and try again.',
    );
  }
  if (!response.ok) {
    const hint =
      response.status === 409
        ? 'Choose a new namespace, or attach the existing one with --variables.'
        : 'Check the environment, variable names and your Variables permissions in the selected organization.';
    throw new ImportError(
      `AgentBase refused to create the Variables namespace (HTTP ${response.status}).`,
      hint,
    );
  }
  const created = await response.json();
  if (typeof created?.id !== 'string' || !created.id) {
    throw new ImportError(
      'AgentBase did not confirm the namespace ID.',
      'Check Variables before trying again.',
    );
  }
  return { id: created.id, name, environment };
}

const REFUSALS = {
  application_token_required:
    'This AgentBase does not offer the import tools to a personal sign-in yet. Use the Studio import instead.',
  person_sign_in_required: 'Sign in as yourself: these tools do not accept an Application.',
  permission_denied:
    'Your role in this organization cannot import agents. Ask an owner or admin to make you a builder, or to run this.',
  not_your_agent:
    'This repository was imported by someone else, and a builder can rebuild only their own imports. Ask them or an admin.',
  organization_required: 'You belong to more than one organization. Run again with --org=<slug>.',
  organization_not_found: 'You are not an active member of that organization. Check --org.',
  github_installation_required:
    'Install an AgentBase GitHub App on the repository, then select it with --github-installation.',
  env_group_not_found:
    'No Variables namespace has that name. Create it in Studio (Variables), or check --variables.',
  model_not_found: 'Your organization has no model with that id or slug. Check --model.',
  developer_role_required:
    'Your account cannot manage Applications, so it cannot subscribe one. The agent is published; subscribe the Application in Studio.',
  developer_account_required:
    'Open the Applications page in Studio once to create your developer account, then run again.',
  application_required: 'You have more than one Application. Run again with --application=<slug>.',
  application_not_found: 'None of your Applications has that id or slug. Check --application.',
};

function refusal(tool, body) {
  const code = body?.error ?? body?.code ?? 'request_failed';
  return new ImportError(
    `${tool} was refused: ${code}.`,
    REFUSALS[code] ?? body?.message ?? 'Open the import in Studio to see what it needs.',
  );
}

/**
 * The whole deploy, given a way to call a tool. Exported so the flow is tested without a
 * network or a browser.
 */
export async function runImport({
  call,
  repoUrl,
  flags = {},
  clientId = /** @type {string | undefined} */ (undefined),
  setupVariables = /** @type {((organizationId: string, name: string, environment: string) => Promise<{ id: string; name: string; environment: string }>) | undefined} */ (
    undefined
  ),
  log = /** @type {(line: string) => void} */ (() => {}),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  pollMs = 5_000,
  timeoutMs = 20 * 60_000,
}) {
  const ok = async (name, args) => {
    const r = await call(name, args);
    if (r.isError) throw refusal(name, r.body);
    return r.body;
  };
  const actions = [
    'status',
    'create-variables',
    'github-installations',
    'github-repos',
    'mcp-access',
    'deployments',
    'runtime',
  ];
  if (actions.filter((key) => flags[key] !== undefined).length > 1) {
    throw new ImportError('Only one import action can run at a time.', 'Choose a single action.');
  }
  if (flags.runtime !== undefined && !['running', 'stopped'].includes(flags.runtime)) {
    throw new ImportError('Invalid runtime state.', 'Use --runtime=running or --runtime=stopped.');
  }
  const githubInstallationId = flags['github-installation'];
  const mcpListings = flags['mcp-listings'];
  if (githubInstallationId === true || mcpListings === true) {
    throw new ImportError(
      'An import option is missing its value.',
      'Use --github-installation=<id> or --mcp-listings=<id,id>.',
    );
  }
  const mcpListingIds =
    typeof mcpListings === 'string'
      ? [
          ...new Set(
            mcpListings
              .split(',')
              .map((id) => id.trim())
              .filter(Boolean),
          ),
        ]
      : undefined;
  const environment = typeof flags.environment === 'string' ? flags.environment : 'Production';

  const who = await ok('agentbase.whoami', {});
  if (who.kind !== 'person')
    throw refusal('agentbase.whoami', { error: 'person_sign_in_required' });
  let organization = who.organization;
  if (typeof flags.org === 'string') {
    organization = (await ok('agentbase.use_organization', { organization: flags.org }))
      .organization;
  }
  if (!organization) throw refusal('agentbase.whoami', { error: 'organization_required' });
  log(`Signed in as ${who.name ?? who.email ?? 'you'}, in ${organization.name}.`);

  const namespaceName = flags['create-variables'];
  if (namespaceName !== undefined) {
    if (!setupVariables || typeof namespaceName !== 'string' || !namespaceName.trim())
      throw new ImportError(
        'Provide a Variables namespace name and local keys.',
        'Use --create-variables=<name> --variable-keys=<KEY,KEY>.',
      );
    const details = await setupVariables(
      organization.organizationId,
      namespaceName.trim(),
      environment,
    );
    log(`Created Variables namespace "${details.name}" for ${details.environment}.`);
    return { details, published: [] };
  }

  const lookup = { repoUrl, environment };
  if (flags['github-installations'] || flags['github-repos']) {
    const details = flags['github-installations']
      ? await ok('agentbase.list_agent_import_github_installations', {})
      : await ok('agentbase.list_agent_import_github_repos', {
          ...(githubInstallationId ? { installationId: githubInstallationId } : {}),
        });
    log(JSON.stringify(details, null, 2));
    return { details, published: [] };
  }

  const getMcpAccess = (importId) => ok('agentbase.get_agent_import_mcp_access', { importId });
  const setMcpAccess = (importId) =>
    ok('agentbase.set_agent_import_mcp_access', { importId, mcpListingIds });
  const controlExisting = flags.status || flags['mcp-access'] || flags.deployments || flags.runtime;
  if (controlExisting) {
    let state = await ok('agentbase.get_agent_import', lookup);
    const { importId } = state;
    let details;
    if (flags['mcp-access']) {
      if (mcpListingIds !== undefined) details = await setMcpAccess(importId);
      else details = await getMcpAccess(importId);
    }
    if (flags.deployments)
      details = await ok('agentbase.list_agent_import_deployments', { importId });
    if (flags.runtime)
      state = await ok('agentbase.set_agent_import_runtime', { importId, state: flags.runtime });
    if (details) log(JSON.stringify(details, null, 2));
    else
      log(
        `Import ${state.status}${state.runtimeState ? ` (${state.runtimeState})` : ''}${state.buildError ? `: ${state.buildError}` : ''}.`,
      );
    if (details?.failed?.length) {
      throw new ImportError(
        'Some MCP access changes failed.',
        'Read the failed entries above and verify the current set with --mcp-access.',
      );
    }
    return { status: state.status, import: state, details, published: [] };
  }

  // Only the first build accepts initial connection and MCP settings. Look up the
  // import before sending these arguments so an ordinary repeat still redeploys in place.
  let existing = false;
  if (githubInstallationId || mcpListingIds !== undefined) {
    const prior = await call('agentbase.get_agent_import', lookup);
    if (!prior.isError) existing = true;
    else if ((prior.body.error ?? prior.body.code) !== 'source_import_not_found')
      throw refusal('agentbase.get_agent_import', prior.body);
  }

  const variables =
    typeof flags.variables === 'string'
      ? flags.variables
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
      : [];
  let state = await ok('agentbase.import_agent', {
    repoUrl,
    environment,
    ...(typeof flags.ref === 'string' ? { ref: flags.ref } : {}),
    ...(typeof flags.name === 'string' ? { name: flags.name } : {}),
    ...(typeof flags.scope === 'string' ? { accessScope: flags.scope } : {}),
    ...(typeof flags.model === 'string' ? { model: flags.model } : {}),
    ...(variables.length ? { variables } : {}),
    ...(!existing && githubInstallationId ? { githubInstallationId } : {}),
    ...(!existing && mcpListingIds !== undefined ? { mcpListingIds } : {}),
  });
  const newVersion = existing || state.newVersion === true;
  log(newVersion ? 'Building the new version.' : 'Importing.');

  const started = Date.now();
  while (state.building) {
    if (Date.now() - started > timeoutMs) {
      throw new ImportError(
        'The build is still running.',
        'It carries on in AgentBase. Check it with `pnpm agentbase:import --status`.',
      );
    }
    await sleep(pollMs);
    state = await ok('agentbase.get_agent_import', lookup);
  }
  if (state.status !== 'SYNCED') {
    throw new ImportError(
      `The import ended ${state.status}${state.buildError ? `: ${state.buildError}` : ''}.`,
      state.next ?? 'Open the import in Studio to read the build log.',
    );
  }
  log(
    `Built ${String(state.commitSha ?? '').slice(0, 8)}: ${state.agents.map((a) => a.name).join(', ')}.`,
  );

  // A first import takes its model with the import; an existing one only when asked again.
  if (newVersion && typeof flags.model === 'string') {
    for (const agent of state.agents) {
      await ok('agentbase.set_agent_model', { agent: agent.id, model: flags.model });
    }
  }

  if (mcpListingIds !== undefined) {
    const changes = newVersion ? await setMcpAccess(state.importId) : undefined;
    const access = await getMcpAccess(state.importId);
    const pending = mcpListingIds.filter((id) => access.requestedListingIds.includes(id));
    const missing = mcpListingIds.filter(
      (id) => !access.mcpListingIds.includes(id) && !pending.includes(id),
    );
    if (changes?.failed?.length || missing.length) {
      throw new ImportError(
        `MCP access could not be applied completely: ${JSON.stringify(changes?.failed?.length ? changes.failed : missing)}.`,
        'Check --mcp-access before publishing or retrying.',
      );
    }
    if (pending.length) log(`MCP access awaiting publisher approval: ${pending.join(', ')}.`);
  }

  const published = [];
  if (flags['no-publish']) return { status: state.status, import: state, published };

  let application = typeof flags.application === 'string' ? flags.application : undefined;
  if (!application && clientId) {
    const apps = await call('agentbase.list_applications', {});
    const mine = apps.isError
      ? undefined
      : (apps.body.items ?? []).find((a) => a.clientId === clientId);
    application = mine?.id;
  }

  for (const agent of state.agents) {
    const pub = await call('agentbase.publish_agent', {
      agent: agent.id,
      ...(flags['acknowledge-sharing'] ? { acknowledgeSharing: true } : {}),
    });
    if (pub.isError && (pub.body.code ?? pub.body.error) === 'listing_sharing_unacknowledged') {
      const items = (pub.body.items ?? []).map(
        (i) => `  - ${i.label ?? i.name ?? JSON.stringify(i)}`,
      );
      throw new ImportError(
        `Publishing ${agent.name} shares these with every subscriber:\n${items.join('\n')}`,
        'Read the list. If you agree, run again with --acknowledge-sharing.',
        2,
      );
    }
    if (pub.isError) throw refusal('agentbase.publish_agent', pub.body);
    const sub = await call('agentbase.subscribe', {
      listingId: pub.body.listingId,
      ...(application ? { application } : {}),
    });
    if (sub.isError) throw refusal('agentbase.subscribe', sub.body);
    published.push({ agent: agent.name, slug: agent.slug, listingId: pub.body.listingId });
    log(`Published ${agent.name} to ${organization.name} and subscribed the Application.`);
  }
  return { status: state.status, import: state, published };
}

/** Browser sign-in with PKCE against AgentBase's public sign-in client. Returns an access token. */
export async function signIn({
  tokenUrl,
  clientId = SIGN_IN_CLIENT,
  open = true,
  log = console.log,
}) {
  const authorizeUrl = authorizeUrlFrom(tokenUrl);
  if (!authorizeUrl) {
    throw new ImportError(
      'AGENTBASE_TOKEN_URL in .env is not a token URL.',
      'Run `pnpm connect` first: it sets and checks the AgentBase addresses.',
    );
  }
  const { verifier, challenge } = pkcePair();
  const state = randomBytes(16).toString('base64url');
  const url = signInUrl({ authorizeUrl, challenge, state, clientId });

  const code = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? '/', CALLBACK);
      if (u.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const good = u.searchParams.get('state') === state && u.searchParams.get('code');
      res.writeHead(good ? 200 : 400, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(
        good
          ? 'Signed in. You can close this tab and go back to the terminal.'
          : 'Sign-in failed. Go back to the terminal.',
      );
      server.close();
      if (good) resolve(u.searchParams.get('code'));
      else
        reject(
          new ImportError(
            'The sign-in did not complete.',
            u.searchParams.get('error_description') ?? 'Run the command again.',
          ),
        );
    });
    server.on('error', (err) =>
      reject(
        new ImportError(
          `Could not listen on port ${CALLBACK_PORT} for the sign-in (${err.code ?? err.message}).`,
          'Another sign-in may be waiting. Close it and run again.',
        ),
      ),
    );
    // Loopback only: the sign-in code is never offered to another machine.
    server.listen(CALLBACK_PORT, '127.0.0.1', () => {
      log(`Sign in to AgentBase in your browser:\n  ${url}`);
      if (open) {
        const opener =
          process.platform === 'darwin'
            ? 'open'
            : process.platform === 'win32'
              ? 'start'
              : 'xdg-open';
        try {
          spawn(opener, [url], {
            stdio: 'ignore',
            detached: true,
            shell: process.platform === 'win32',
          })
            .on('error', () => {})
            .unref();
        } catch {
          /* the URL is printed above */
        }
      }
    });
    setTimeout(() => {
      server.close();
      reject(new ImportError('Nobody signed in within five minutes.', 'Run the command again.'));
    }, 5 * 60_000).unref();
  });

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: CALLBACK,
      code_verifier: verifier,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new ImportError(
      'AgentBase did not accept the sign-in.',
      'This AgentBase may not offer personal sign-in for coding tools yet. Use the Studio import instead.',
    );
  }
  return json.access_token;
}

function git(root, ...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

/** What must be true of the checkout before AgentBase can build it. */
export function repositoryState(root, run = git) {
  let remote;
  try {
    remote = run(root, 'remote', 'get-url', 'origin');
  } catch {
    throw new ImportError(
      'This project has no `origin` remote.',
      'Push it to a git host first; AgentBase clones the repository to build it.',
    );
  }
  const repoUrl = httpsRepoUrl(remote);
  if (!repoUrl)
    throw new ImportError(
      `AgentBase cannot fetch ${remote}.`,
      'Use an https or ssh remote on a git host AgentBase can reach.',
    );
  const dirty = run(root, 'status', '--porcelain') !== '';
  let unpushed;
  try {
    unpushed = run(root, 'rev-list', '--count', '@{upstream}..HEAD') !== '0';
  } catch {
    unpushed = true;
  }
  return { repoUrl, branch: run(root, 'rev-parse', '--abbrev-ref', 'HEAD'), dirty, unpushed };
}

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const flags = parseFlags(process.argv.slice(2));
  const envPath = `${root}.env`;
  const env = existsSync(envPath) ? parseEnvFile(readFileSync(envPath, 'utf8')) : {};
  if (isPlaceholder(env.AGENTBASE_URL) || isPlaceholder(env.AGENTBASE_TOKEN_URL)) {
    throw new ImportError(
      'This project is not connected to AgentBase yet.',
      'Run `pnpm connect` first.',
    );
  }
  const variableSetup = flags['create-variables'] !== undefined;
  const variableKeys =
    typeof flags['variable-keys'] === 'string'
      ? [...new Set(flags['variable-keys'].split(',').map((key) => key.trim()))]
      : [];
  if (
    variableSetup &&
    (variableKeys.length === 0 || variableKeys.some((key) => !/^[A-Z_][A-Z0-9_]*$/.test(key)))
  )
    throw new ImportError('Provide valid local variable names.', 'Use --variable-keys=<KEY,KEY>.');
  const missing = variableKeys.filter((key) => isPlaceholder(env[key]));
  if (variableSetup && missing.length) {
    throw new ImportError(
      `Missing values in .env for ${missing.join(', ')}.`,
      'Set them locally and run again.',
    );
  }
  const discovery = flags['github-installations'] || flags['github-repos'];
  const control =
    variableSetup ||
    discovery ||
    flags.status ||
    flags['mcp-access'] ||
    flags.deployments ||
    flags.runtime;
  const repo =
    variableSetup || discovery
      ? {}
      : typeof flags['repo-url'] === 'string'
        ? { repoUrl: flags['repo-url'], dirty: false, unpushed: false }
        : repositoryState(root);
  if (!control && (repo.dirty || repo.unpushed)) {
    throw new ImportError(
      'There are changes AgentBase would not see.',
      'Commit and push first: AgentBase builds what is on the git host, not what is on this computer.',
    );
  }
  if (!flags.ref && repo.branch && repo.branch !== 'HEAD') flags.ref = repo.branch;

  if (!control && existsSync(`${root}agentbase.import.json`)) {
    const required =
      JSON.parse(readFileSync(`${root}agentbase.import.json`, 'utf8')).requiredEnv ?? [];
    if (required.length && typeof flags.variables !== 'string') {
      console.log(
        `Note: the agents need ${required.join(', ')}. On a first import, name the Variables namespace that holds them with --variables="<name>".`,
      );
    }
  }

  const token = await signIn({
    tokenUrl: env.AGENTBASE_TOKEN_URL,
    clientId: env.AGENTBASE_MCP_CLIENT_ID || SIGN_IN_CLIENT,
    open: !flags['no-open'],
  });
  const result = await runImport({
    call: (name, args) => callTool({ apiUrl: env.AGENTBASE_URL, token, name, args }),
    repoUrl: repo.repoUrl,
    flags,
    clientId: env.AGENTBASE_CLIENT_ID,
    setupVariables: (organizationId, name, environment) =>
      createVariables({
        apiUrl: env.AGENTBASE_URL,
        token,
        organizationId,
        name,
        environment,
        values: Object.fromEntries(variableKeys.map((key) => [key, env[key]])),
      }),
    log: (line) => console.log(line),
  });
  if (result.published.length) {
    console.log(
      '\nThe agents are hosted. To use them from the web app here, set PRECAST_LOCAL_AGENTS=0 in .env and run `pnpm poc`.',
    );
  }
}

/** One sentence and what to do about it; the stack only with PRECAST_DEBUG=1. */
function exitWithReason(err) {
  console.error(`\n${err?.message ?? err}`);
  if (err?.hint) console.error(err.hint);
  if (process.env.PRECAST_DEBUG === '1' && err?.stack) console.error(err.stack);
  process.exit(err?.exitCode ?? 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch(exitWithReason);
}
