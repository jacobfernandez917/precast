#!/usr/bin/env node
/**
 * agentbase-import — put this project's agents on AgentBase from the terminal.
 *
 *   pnpm agentbase:import                       # sign in, import, publish, subscribe
 *   pnpm agentbase:import --status              # where the import stands; changes nothing
 *   pnpm agentbase:import --variables="My Project" --model=<slug> --mcp-listings=<id,id>
 *   pnpm agentbase:import --create-variables=<namespace> --variable-keys=DATABASE_URL
 *   pnpm agentbase:import --update-variables=<namespace-id> --variable-keys=DATABASE_URL
 *   pnpm agentbase:import --github-setup="<app name>" --github-org=<owner>
 *   pnpm agentbase:import --rollback=<deployment-id> --expected-active=<deployment-id>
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
 * You sign in as yourself in the browser. A private workspace cache reuses an unexpired
 * access token. Use --sign-out to remove the cache. Import calls only name the Variables namespace (`--variables`).
 * An explicit --create-variables command can send selected .env values directly to the
 * AgentBase Variables API; they never go through an MCP tool call.
 *
 * Nothing here is a new permission: AgentBase checks the same role Studio's import page does.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isPlaceholder } from './connect-agentbase.mjs';
import { parseEnvFile, setEnvValue } from './provision-db.mjs';
import { restrictEnvFile } from './local-secrets.mjs';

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

const LISTING_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const APPLICATION_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function secureAgentBaseUrl(value) {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new ImportError('Provide a secure AgentBase URL.', 'Use HTTPS or a local loopback URL.');
  }
  return url.href.replace(/\/+$/, '');
}

/** The Studio Precast connection block, saved without printing its secret. */
export async function setupApplication({
  apiUrl,
  token,
  slug,
  model,
  listingIds,
  organization,
  resumeExisting = false,
  writeConnection,
  fetch = globalThis.fetch,
}) {
  const api = secureAgentBaseUrl(apiUrl);
  async function request(path, body = undefined) {
    const response = await fetch(`${api}/developer/apps${path}`, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        ...(organization ? { 'x-org-id': organization } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }).catch(() => {
      throw new ImportError(
        'Could not reach the AgentBase Applications API.',
        'Retry the same Application slug.',
      );
    });
    return { response, body: await response.json().catch(() => ({})) };
  }
  async function requireSuccess(path, body = undefined) {
    const result = await request(path, body);
    if (!result.response.ok) {
      throw new ImportError(
        `AgentBase refused Application setup (HTTP ${result.response.status}).`,
        'Check your developer access and the Application or listing in Studio. Retry with the same slug.',
      );
    }
    return result.body;
  }

  const modelMatch = await callTool({
    apiUrl: api,
    token,
    name: 'agentbase.get_model',
    args: { slug: model },
    org: organization,
    fetch,
  });
  if (modelMatch.isError || !LISTING_ID.test(modelMatch.body?.listingId ?? '')) {
    throw new ImportError(
      'The selected AgentBase model was not found.',
      'Use the model listing slug.',
    );
  }

  const created = await request('', { name: slug, slug });
  const duplicate = created.response.status === 409 && created.body.code === 'slug_already_exists';
  if (duplicate && !resumeExisting) {
    throw new ImportError(
      'An Application already has this slug.',
      'Choose a new slug, or use --resume-application after confirming this is the Application for this project.',
    );
  }
  const applicationId = created.response.ok
    ? created.body.id
    : duplicate
      ? created.body.existingId
      : null;
  if (!LISTING_ID.test(applicationId ?? '')) {
    throw new ImportError(
      `AgentBase did not confirm Application creation (HTTP ${created.response.status}).`,
      'Check Applications in Studio, then retry with the same slug.',
    );
  }
  // The developer endpoint checks ownership, including on a same-slug retry.
  const credentials = await requireSuccess(`/${applicationId}/credentials?include_secret=true`);
  if (
    typeof credentials.clientId !== 'string' ||
    !/^[\w.-]+$/.test(credentials.clientId) ||
    typeof credentials.clientSecret !== 'string' ||
    !/^[\w.-]+$/.test(credentials.clientSecret)
  ) {
    throw new ImportError(
      'AgentBase did not return usable Application credentials.',
      'Check the Precast tab in Studio.',
    );
  }
  await writeConnection({
    AGENTBASE_URL: api,
    AGENTBASE_TOKEN_URL: secureAgentBaseUrl(credentials.tokenUrl),
    AGENTBASE_CLIENT_ID: credentials.clientId,
    AGENTBASE_CLIENT_SECRET: credentials.clientSecret,
    AGENTBASE_LLM_MODEL: model,
  });

  const path = `/${applicationId}/subscriptions`;
  const required = [...new Set([modelMatch.body.listingId, ...listingIds])];
  async function activeListings() {
    const { items } = await requireSuccess(path);
    return new Set(
      (items ?? []).filter(({ status }) => status === 'ACTIVE').map(({ listingId }) => listingId),
    );
  }
  const active = await activeListings();
  for (const listingId of required) {
    if (active.has(listingId)) continue;
    try {
      await requireSuccess(path, { listingId });
    } catch (err) {
      throw new ImportError(`Subscription for ${listingId} failed. ${err.message}`, err.hint);
    }
  }
  const verified = await activeListings();
  const outstanding = required.filter((listingId) => !verified.has(listingId));
  if (outstanding.length) {
    throw new ImportError(
      `Subscriptions are not active for ${outstanding.join(', ')}.`,
      'Review listing approvals in Studio, then rerun setup.',
    );
  }
  return { applicationId, subscriptions: required.length };
}

/** Create a dedicated Variables namespace using the same write-only API as Studio. */
export async function createVariables({
  apiUrl,
  token,
  organizationId,
  name,
  namespaceId = /** @type {string | undefined} */ (undefined),
  environment,
  values,
  runtimeOnly = false,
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
  if (
    namespaceId !== undefined &&
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(namespaceId)
  ) {
    throw new ImportError(
      'Provide a valid Variables namespace ID.',
      'Use the ID of the existing namespace.',
    );
  }
  const vars = Object.entries(values).map(([key, value]) => ({
    name: key,
    value,
    environment,
    isSecret: true,
    scope: runtimeOnly ? 'runtime' : 'both',
  }));
  let response;
  try {
    const endpoint = namespaceId ? `/env-groups/${namespaceId}/values` : '/env-groups';
    response = await fetch(`${url.href.replace(/\/+$/, '')}${endpoint}`, {
      method: namespaceId ? 'PATCH' : 'POST',
      redirect: 'error',
      headers: {
        authorization: `Bearer ${token}`,
        'x-org-id': organizationId,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(
        namespaceId
          ? { environment, vars: vars.map(({ name, value }) => ({ name, value })) }
          : { name, environments: [environment], vars },
      ),
    });
  } catch {
    throw new ImportError(
      'Could not reach the AgentBase Variables API.',
      'Check the connected AgentBase URL and try again.',
    );
  }
  if (!response.ok) {
    const hint =
      !namespaceId && response.status === 409
        ? 'Choose a new namespace, or attach the existing one with --variables.'
        : 'Check the environment, variable names and your Variables permissions in the selected organization.';
    throw new ImportError(`AgentBase refused the Variables write (HTTP ${response.status}).`, hint);
  }
  const created = await response.json();
  if (typeof created?.id !== 'string' || !created.id) {
    throw new ImportError(
      'AgentBase did not confirm the namespace ID.',
      'Check Variables before trying again.',
    );
  }
  return { id: created.id, name: namespaceId ? String(created.name) : name, environment };
}

/** Start/resume Studio's registration and let the person submit the manifest on GitHub. */
export async function githubSetup({
  apiUrl,
  token,
  organizationId,
  appName,
  githubOrg,
  resumeId,
  open = true,
  log = console.log,
  fetch = globalThis.fetch,
}) {
  if (resumeId && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(resumeId))
    throw new ImportError(
      'Provide a valid GitHub App connection ID.',
      'Check the connection from the first setup attempt.',
    );
  const base = apiUrl.replace(/\/+$/, '') + '/source-imports/github/apps';
  const headers = {
    authorization: `Bearer ${token}`,
    'x-org-id': organizationId,
    'content-type': 'application/json',
  };
  const response = await fetch(base + (resumeId ? `/${resumeId}/resume` : ''), {
    method: 'POST',
    redirect: 'error',
    headers,
    body: JSON.stringify(resumeId ? {} : { name: appName, githubOrg }),
  });
  let registration;
  let installUrl;
  if (response.ok) registration = await response.json();
  else if (resumeId && response.status === 409) {
    const existing = await fetch(base, { headers, redirect: 'error' });
    if (existing.ok) {
      const app = (await existing.json()).items?.find((item) => item.id === resumeId);
      if (app?.status === 'INSTALLED') return { id: resumeId };
      if (app?.status === 'REGISTERED') installUrl = app.installUrl;
    }
  }
  if (!registration && !installUrl)
    throw new ImportError(
      `AgentBase refused GitHub App setup (HTTP ${response.status}).`,
      'Check that you can import agents in the selected organization.',
    );
  const id = registration?.id ?? resumeId;
  const target = new URL(registration?.postUrl ?? installUrl);
  const path = installUrl
    ? /^\/apps\/[^/]+\/installations\/new$/
    : /^\/(?:organizations\/[^/]+\/)?settings\/apps\/new$/;
  if (
    target.origin !== 'https://github.com' ||
    target.username ||
    target.password ||
    !path.test(target.pathname) ||
    !target.searchParams.get('state') ||
    (!installUrl && !registration?.manifest) ||
    typeof id !== 'string'
  ) {
    throw new ImportError(
      'AgentBase returned an invalid GitHub registration.',
      'Check the connected AgentBase instance.',
    );
  }
  const escape = (value) =>
    value.replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c],
    );
  const entry = '/' + randomBytes(24).toString('base64url');
  const action = installUrl
    ? `<a href="${escape(target.href)}">Continue to GitHub</a>`
    : `<form method="post" action="${escape(target.href)}"><input type="hidden" name="manifest" value="${escape(JSON.stringify(registration.manifest))}"><button>Continue to GitHub</button></form>`;
  const page = `<!doctype html><meta charset="utf-8"><title>Connect GitHub to AgentBase</title>
<h1>Connect GitHub to AgentBase</h1><p>Approve the app and choose its repositories on GitHub. Use the same AgentBase organization in the browser when GitHub returns you to AgentBase.</p>
${action}`;
  await new Promise((resolve, reject) => {
    const local = createServer((req, res) => {
      if (req.method !== 'GET' || req.url !== entry) {
        res.writeHead(404).end();
        return;
      }
      res
        .writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'content-security-policy':
            "default-src 'none'; form-action https://github.com; frame-ancestors 'none'",
        })
        .end(page);
      local.close();
      clearTimeout(timer);
      resolve(undefined);
    });
    const timer = setTimeout(() => {
      local.close();
      reject(
        new ImportError(
          'The GitHub setup page was not opened.',
          `Run again with --github-resume=${id}.`,
        ),
      );
    }, 5 * 60_000);
    local.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    local.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${local.address().port}${entry}`;
      log(`Open the GitHub setup page in your browser:\n  ${url}\nConnection ID: ${id}`);
      if (open) {
        const opener =
          process.platform === 'darwin'
            ? 'open'
            : process.platform === 'win32'
              ? 'start'
              : 'xdg-open';
        const child = spawn(opener, [url], {
          stdio: 'ignore',
          detached: true,
          shell: process.platform === 'win32',
        });
        child.on('error', () => {});
        child.unref();
      }
    });
  });
  return { id };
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
  hosted_web_publication_conflict:
    'Run --web=status, review the current publication, and use its version if you still want to change it.',
  hosted_web_release_not_cancellable:
    'Run --web=status to see whether the release has already finished.',
  hosted_web_release_unreachable:
    'Check the release runtime logs and its readiness endpoint before publishing or rolling back.',
  hosted_web_submission_failed:
    'The worker could not accept the build. Run --web=status, then queue a new release ID to retry.',
  hosted_web_variables_missing:
    'Add the required runtime Variables to the selected namespaces before saving deploy on push or building.',
  hosted_web_custom_domains_disabled:
    'Custom domains are paused. Run --web=status and open the managed hostname.',
  hosted_web_domain_not_found: 'Run --web=status to check which custom domains belong to this app.',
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
  setupGithub = /** @type {((organizationId: string) => Promise<{id: string}>) | undefined} */ (
    undefined
  ),
  setupVariables = /** @type {((organizationId: string, name: string, environment: string, updating?: boolean) => Promise<{ id: string; name: string; environment: string }>) | undefined} */ (
    undefined
  ),
  recordState = /** @type {(receipt: Record<string, unknown>) => void} */ (() => {}),
  log = /** @type {(line: string) => void} */ (() => {}),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  pollMs = 5_000,
  timeoutMs = 20 * 60_000,
}) {
  let targetOrg;
  const scopedCall = (name, args) => call(name, args, targetOrg);
  const ok = async (name, args) => {
    const r = await scopedCall(name, args);
    if (r.isError) throw refusal(name, r.body);
    return r.body;
  };
  const actions = [
    'status',
    'resume',
    'create-variables',
    'update-variables',
    'list-variables',
    'github-setup',
    'github-resume',
    'rollback',
    'disable-auto-deploy',
    'github-installations',
    'github-repos',
    'web-target',
    'web',
    'mcp-access',
    'deployments',
    'runtime',
  ];
  const privateSubscription = flags.scope === 'private' || flags['subscribe-private'] === true;
  if (flags['subscribe-private'] !== undefined && flags['subscribe-private'] !== true) {
    throw new ImportError(
      'Use --subscribe-private without a value.',
      'Name the Application with --application=<slug>.',
    );
  }
  if (flags['subscribe-private'] && (flags['no-publish'] || flags.scope === 'organization')) {
    throw new ImportError(
      'Private subscription conflicts with the selected options.',
      'Use --subscribe-private with --resume to connect an existing Only me import, or --scope=private for a new deploy.',
    );
  }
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
  targetOrg = organization.organizationId;
  log(`Signed in as ${who.name ?? who.email ?? 'you'}, in ${organization.name}.`);

  if (flags.wait !== undefined || flags.promote !== undefined) {
    if (
      flags.web !== 'deploy' ||
      (flags.wait !== undefined && flags.wait !== true) ||
      (flags.promote !== undefined && flags.promote !== true) ||
      (flags.promote && flags.environment !== 'Production')
    ) {
      throw new ImportError(
        'Invalid web deployment options.',
        'Use --wait with --web=deploy, or --promote with a Production deploy.',
      );
    }
  }

  if (flags.web !== undefined) {
    const action = flags.web;
    const appId = flags['web-id'];
    const releaseId = flags['web-release'];
    const name = flags['web-name'];
    const variables = flags['web-variable-groups'];
    const version = flags['web-version'];
    const hostname = flags['web-hostname'];
    const common = { action, appId };
    if (
      ['promote', 'rollback', 'unpublish'].includes(action) &&
      !(
        typeof version === 'string' &&
        /^\d+$/.test(version) &&
        Number.isSafeInteger(Number(version))
      )
    ) {
      throw new ImportError(
        'Provide the current app publication version.',
        'Run --web=status, then use --web-version=<current-version>.',
      );
    }
    if (action === 'cancel' && !(typeof releaseId === 'string' && releaseId.trim())) {
      throw new ImportError('Choose the build to cancel.', 'Use --web-release=<release-id>.');
    }
    if (action === 'remove-domain' && !(typeof hostname === 'string' && hostname.trim())) {
      throw new ImportError(
        'Choose the custom domain to remove.',
        'Use --web-hostname=<hostname>.',
      );
    }
    if (action === 'rename' && !(typeof name === 'string' && name.trim())) {
      throw new ImportError('Provide a new app name.', 'Use --web-name=<name>.');
    }
    if (
      action === 'enable-deploy-on-push' &&
      (typeof flags.ref !== 'string' ||
        !flags.ref.trim() ||
        !['Preview', 'Production'].includes(flags.environment))
    ) {
      throw new ImportError(
        'Choose the GitHub branch and deployment environment.',
        'Use --ref=<branch> --environment=Preview|Production. Production publishes successful builds.',
      );
    }
    const variableGroupIds =
      typeof variables === 'string'
        ? variables
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean)
        : [];
    const actions = {
      list: { action },
      create: { action, name, repoUrl, githubInstallationId },
      status: common,
      inspect: { ...common, ...(typeof flags.ref === 'string' ? { ref: flags.ref } : {}) },
      rename: { ...common, name: typeof name === 'string' ? name.trim() : name },
      deploy: {
        ...common,
        releaseId,
        commit: flags['expect-commit'],
        environment: flags.environment,
        variableGroupIds,
      },
      'enable-deploy-on-push': {
        ...common,
        branch: flags.ref,
        environment: flags.environment,
        variableGroupIds,
      },
      'disable-deploy-on-push': common,
      cancel: { ...common, releaseId },
      preview: { ...common, releaseId },
      logs: { ...common, releaseId, kind: flags['web-log-kind'] ?? 'build' },
      promote: { ...common, releaseId, expectedVersion: Number(version) },
      rollback: { ...common, releaseId, expectedVersion: Number(version) },
      unpublish: { ...common, expectedVersion: Number(version) },
      'add-domain': { ...common, hostname },
      'verify-domain': { ...common, hostname },
      'remove-domain': { ...common, hostname },
    };
    if (typeof action !== 'string' || !Object.hasOwn(actions, action)) {
      throw new ImportError('Unknown managed web action.', 'Run pnpm agentbase:import --help.');
    }
    let details = await ok('agentbase.hosted_web', actions[action]);
    if (action === 'deploy' && (flags.wait || flags.promote)) {
      let elapsed = 0;
      for (;;) {
        const status = await ok('agentbase.hosted_web', { action: 'status', appId });
        const release = status.releases?.find((entry) => entry.id === releaseId);
        if (release?.status === 'SUCCEEDED') {
          details = flags.promote
            ? await ok('agentbase.hosted_web', {
                action: 'promote',
                appId,
                releaseId,
                expectedVersion: status.version,
              })
            : release;
          break;
        }
        if (['FAILED', 'CANCELLED'].includes(release?.status)) {
          const output = await scopedCall('agentbase.hosted_web', {
            action: 'logs',
            appId,
            releaseId,
            kind: 'build',
          });
          if (!output.isError && typeof output.body?.log === 'string')
            log(output.body.log.slice(-12_000));
          throw new ImportError(
            'The web build did not succeed.',
            'Review its build logs and retry the deployment.',
          );
        }
        if (elapsed >= timeoutMs)
          throw new ImportError(
            'The web build is still running.',
            'Use --web=status to check its progress.',
          );
        await sleep(pollMs);
        elapsed += pollMs;
      }
    }
    if (action === 'status' || (action === 'deploy' && flags.promote)) {
      const address = details.publicUrl ?? (details.hostname && `https://${details.hostname}`);
      if (address) {
        const publicUrl = new URL(address).origin;
        details = {
          ...details,
          publicUrl,
          oauthCallbacks: {
            google: `${publicUrl}/api/auth/callback/google`,
            microsoft: `${publicUrl}/api/auth/callback/microsoft`,
          },
        };
      }
    }
    log(JSON.stringify(details, null, 2));
    return { published: [], details };
  }

  if (flags['web-target'] !== undefined) {
    if (!repoUrl || typeof githubInstallationId !== 'string') {
      throw new ImportError(
        'Web target discovery needs a GitHub repository and connection.',
        'Use --github-installation=<id> and, if needed, --repo-url=<url>.',
      );
    }
    const target = await ok('agentbase.inspect_web_app_target', {
      repoUrl,
      ref: flags.ref,
      githubInstallationId,
    });
    if (!target.webApp) {
      throw new ImportError(
        'This revision declares no web target.',
        'Check agentbase.import.json.',
      );
    }
    log(JSON.stringify(target, null, 2));
    return { published: [] };
  }

  if (flags['github-setup'] !== undefined || flags['github-resume'] !== undefined) {
    if (!setupGithub || typeof (flags['github-setup'] ?? flags['github-resume']) !== 'string')
      throw new ImportError(
        'Provide a GitHub App name or connection ID.',
        'Use --github-setup=<name> or --github-resume=<id>.',
      );
    const details = await setupGithub(organization.organizationId);
    log(
      'Finish the GitHub approval in the browser, then verify access with --github-installations and --github-repos.',
    );
    return { details, published: [] };
  }
  if (flags['list-variables']) {
    const details = await ok('agentbase.list_agent_import_variables', {});
    log(JSON.stringify(details, null, 2));
    return { details, published: [] };
  }
  const updating = flags['update-variables'] !== undefined;
  const namespaceName = flags['create-variables'] ?? flags['update-variables'];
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
      updating,
    );
    log(
      `${updating ? 'Updated' : 'Created'} Variables namespace "${details.name}" for ${details.environment}.`,
    );
    if (details.id) log(`Namespace ID: ${details.id}`);
    return { details, published: [] };
  }

  const lookup = { repoUrl, environment };
  const record = (source, details = {}) =>
    recordState({
      organizationId: targetOrg,
      environment,
      importId: source.importId,
      commitSha: source.commitSha,
      repoDigest: createHash('sha256').update(repoUrl).digest('hex'),
      agentIds: source.agents?.map((agent) => agent.id) ?? [],
      ...details,
    });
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
  const waitForBuild = async (state) => {
    const started = Date.now();
    while (state.building) {
      if (Date.now() - started > timeoutMs)
        throw new ImportError(
          'The build is still running.',
          'It carries on in AgentBase. Check it with --status.',
        );
      await sleep(pollMs);
      state = await ok('agentbase.get_agent_import', lookup);
    }
    if (state.status !== 'SYNCED')
      throw new ImportError(
        `The import ended ${state.status}${state.buildError ? `: ${state.buildError}` : ''}.`,
        state.next ?? 'Open the import in Studio to read the build log.',
      );
    return state;
  };
  const controlExisting =
    flags.status ||
    flags['mcp-access'] ||
    flags.deployments ||
    flags.runtime ||
    flags.rollback ||
    flags['disable-auto-deploy'];
  if (controlExisting) {
    let state = await ok('agentbase.get_agent_import', lookup);
    const { importId } = state;
    let details;
    if (flags['disable-auto-deploy'])
      state = await ok('agentbase.disable_agent_import_auto_deploy', { importId });
    if (flags.rollback) {
      const deploymentId = flags.rollback;
      const expectedActiveDeploymentId = flags['expected-active'];
      if (typeof deploymentId !== 'string' || typeof expectedActiveDeploymentId !== 'string')
        throw new ImportError(
          'Select a rollback target and the current active deployment.',
          'Use --deployments, then --rollback=<id> --expected-active=<id>.',
        );
      const { items } = await ok('agentbase.list_agent_import_deployments', { importId });
      const target = items.find(
        (item) => item.id === deploymentId && !item.active && item.status === 'SUCCEEDED',
      );
      if (
        !target?.commitSha ||
        items.find((item) => item.active)?.id !== expectedActiveDeploymentId
      )
        throw new ImportError(
          'The rollback target or active deployment changed.',
          'Read --deployments and review the target again.',
        );
      state = await waitForBuild(
        await ok('agentbase.rollback_agent_import', {
          importId,
          deploymentId,
          expectedActiveDeploymentId,
        }),
      );
      const history = await ok('agentbase.list_agent_import_deployments', { importId });
      if (
        state.commitSha !== target.commitSha ||
        !history.items.some((item) => item.active && item.commitSha === target.commitSha)
      )
        throw new ImportError(
          'AgentBase did not verify the rollback commit as active.',
          'Check --deployments before retrying.',
        );
      record(state, { deploymentId });
      log(`Rolled back to ${target.commitSha}.`);
    }
    if (flags['mcp-access']) {
      if (mcpListingIds !== undefined) details = await setMcpAccess(importId);
      else details = await getMcpAccess(importId);
      for (const warning of details?.behaviorWarnings ?? []) {
        log(
          `Review tool behavior in Studio → MCP Servers: ${warning.server} · ${warning.tool}. Calls can be held until the behavior is reviewed.`,
        );
      }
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
  if (!flags.resume && (githubInstallationId || mcpListingIds !== undefined)) {
    const prior = await scopedCall('agentbase.get_agent_import', lookup);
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
  let state = flags.resume
    ? await ok('agentbase.get_agent_import', lookup)
    : await ok('agentbase.import_agent', {
        repoUrl,
        environment,
        ...(typeof flags.ref === 'string' ? { ref: flags.ref } : {}),
        ...(typeof flags.name === 'string' ? { name: flags.name } : {}),
        ...(privateSubscription
          ? { accessScope: 'private' }
          : typeof flags.scope === 'string'
            ? { accessScope: flags.scope }
            : {}),
        ...(typeof flags.model === 'string' ? { model: flags.model } : {}),
        ...(typeof flags['expect-commit'] === 'string'
          ? { expectedCommitSha: flags['expect-commit'] }
          : {}),
        ...(variables.length ? { variables } : {}),
        ...(!existing && githubInstallationId ? { githubInstallationId } : {}),
        ...(!existing && mcpListingIds !== undefined ? { mcpListingIds } : {}),
      });
  const newVersion = existing || state.newVersion === true;
  const modelConfiguredBeforeBuild = state.modelConfiguredBeforeBuild === true;
  log(
    flags.resume
      ? 'Resuming the existing import.'
      : newVersion
        ? 'Building the new version.'
        : 'Importing.',
  );

  state = await waitForBuild(state);
  if (typeof flags['expect-commit'] === 'string' && state.commitSha !== flags['expect-commit'])
    throw new ImportError(
      'The deployment built a different commit than requested.',
      'Check --deployments and the pushed branch before publishing.',
    );
  log(
    `Built ${String(state.commitSha ?? '').slice(0, 8)}: ${state.agents.map((a) => a.name).join(', ')}.`,
  );

  // A first import takes its model with the import; an existing one only when asked again.
  if (newVersion && !modelConfiguredBeforeBuild && typeof flags.model === 'string') {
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

  record(state, {
    ...(typeof flags.model === 'string' ? { model: flags.model } : {}),
    ...(mcpListingIds !== undefined ? { mcpListingIds } : {}),
    ...(typeof flags.scope === 'string' && !newVersion && !flags.resume
      ? { initialScope: flags.scope }
      : {}),
  });
  const published = [];
  if (flags['no-publish']) return { status: state.status, import: state, published };

  let application = typeof flags.application === 'string' ? flags.application : undefined;
  if (!application && clientId) {
    const apps = await scopedCall('agentbase.list_applications', {});
    const mine = apps.isError
      ? undefined
      : (apps.body.items ?? []).find((a) => a.clientId === clientId);
    application = mine?.id;
  }

  if (privateSubscription) {
    if (!application) throw refusal('agentbase.subscribe', { code: 'application_required' });
    if (!state.agents.length)
      throw new ImportError(
        'The import has no registered agent to subscribe to.',
        'Check the import in Studio.',
      );

    const privateSubscriptions = [];
    const attempts = Math.max(
      1,
      Math.ceil(Math.min(timeoutMs, 120_000) / Math.max(pollMs, 250)) + 1,
    );
    for (const agent of state.agents) {
      let listingId;
      for (let attempt = 0; attempt < attempts; attempt++) {
        const visibility = await ok('agentbase.get_agent_visibility', { agent: agent.id });
        if (visibility.scope !== 'private') {
          throw new ImportError(
            `${agent.name} is not Only me.`,
            'Review its visibility in Studio before subscribing the Application.',
          );
        }
        listingId = visibility.privateListingId;
        // Older AgentBase releases expose the private listing through the creator's catalogue.
        if (!Object.hasOwn(visibility, 'privateListingId')) {
          const result = await scopedCall('agentbase.get_agent', { slug: agent.slug });
          if (
            result.isError &&
            (result.body.code ?? result.body.error) !== 'not_found_or_unpublished'
          )
            throw refusal('agentbase.get_agent', result.body);
          if (!result.isError && result.body.agentCardUrl) {
            const expected = `/proxy/a2a/${organization.slug}/${agent.slug}/.well-known/agent.json`;
            if (new URL(result.body.agentCardUrl).pathname === expected)
              listingId = result.body.listingId;
          }
        }
        if (typeof listingId === 'string' && listingId) break;
        if (attempt === 0) log(`Waiting for ${agent.name}'s private listing.`);
        if (attempt + 1 < attempts) await sleep(pollMs);
      }
      if (!listingId)
        throw new ImportError(
          `${agent.name}'s private listing is not available.`,
          'Sign in as the agent creator, check the listing in Studio, and retry with --resume --subscribe-private.',
        );
      privateSubscriptions.push({ agent: agent.name, slug: agent.slug, listingId });
    }
    for (const { listingId } of privateSubscriptions)
      await ok('agentbase.subscribe', { listingId, application });
    const access = await ok('agentbase.list_subscriptions', { application });
    const active = new Set(
      (access.items ?? []).filter((item) => item.status === 'ACTIVE').map((item) => item.listingId),
    );
    if (privateSubscriptions.some(({ listingId }) => !active.has(listingId)))
      throw new ImportError(
        'AgentBase did not verify all private subscriptions as active.',
        'Check the Application subscriptions and retry with --resume --subscribe-private.',
      );
    record(state, {
      listingIds: privateSubscriptions.map(({ listingId }) => listingId),
      applicationId: application,
    });
    for (const { agent } of privateSubscriptions)
      log(`Subscribed the Application to Only me agent ${agent}.`);
    return { status: state.status, import: state, published, privateSubscriptions };
  }

  for (const agent of state.agents) {
    const pub = await scopedCall('agentbase.publish_agent', {
      agent: agent.id,
      ...(flags['acknowledge-sharing'] ? { acknowledgeSharing: true } : {}),
    });
    if (pub.isError && (pub.body.code ?? pub.body.error) === 'listing_sharing_unacknowledged') {
      const items = (pub.body.items ?? []).map(
        (i) => `  - ${i.label ?? i.name ?? JSON.stringify(i)}`,
      );
      throw new ImportError(
        `Publishing ${agent.name} shares these with every subscriber:\n${items.join('\n')}`,
        'Read the list. If you agree, run again with --resume --acknowledge-sharing.',
        2,
      );
    }
    if (pub.isError) throw refusal('agentbase.publish_agent', pub.body);
    const sub = await scopedCall('agentbase.subscribe', {
      listingId: pub.body.listingId,
      ...(application ? { application } : {}),
    });
    if (sub.isError) throw refusal('agentbase.subscribe', sub.body);
    published.push({ agent: agent.name, slug: agent.slug, listingId: pub.body.listingId });
    log(`Published ${agent.name} to ${organization.name} and subscribed the Application.`);
  }
  record(state, {
    listingIds: published.map(({ listingId }) => listingId),
    ...(application ? { applicationId: application } : {}),
  });
  return { status: state.status, import: state, published };
}

/** Browser sign-in with PKCE against AgentBase's public sign-in client. Returns an access token. */
export async function signIn({
  tokenUrl,
  clientId = SIGN_IN_CLIENT,
  open = true,
  log = console.log,
  onRefreshToken = /** @type {(token: string) => void} */ (() => {}),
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
  if (typeof json.refresh_token === 'string') onRefreshToken(json.refresh_token);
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

function sessionDirectory(root, create = false) {
  const state = join(root, '.precast');
  const directory = join(state, 'run');
  for (const path of [state, directory]) {
    let stat;
    try {
      if (!existsSync(path) && create) mkdirSync(path, { recursive: true, mode: 0o700 });
      stat = lstatSync(path);
    } catch {
      return null;
    }
    if (
      !stat.isDirectory() ||
      (process.getuid && stat.uid !== process.getuid()) ||
      stat.mode & 0o022
    )
      return null;
  }
  return directory;
}

function unexpiredToken(token) {
  if (typeof token !== 'string') return false;
  try {
    const { exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return Number.isFinite(exp) && exp * 1000 > Date.now() + 30_000;
  } catch {
    return false;
  }
}

export async function signInForWorkspace(root, options, authenticate = signIn) {
  const directory = sessionDirectory(root, true);
  if (!directory) return authenticate(options);
  const key = createHash('sha256')
    .update(JSON.stringify([options.tokenUrl, options.clientId]))
    .digest('hex');
  const file = join(directory, `agentbase-session-${key}`);
  let refreshToken;
  try {
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (
        stat.isFile() &&
        stat.size <= 64_000 &&
        !(stat.mode & 0o077) &&
        (!process.getuid || stat.uid === process.getuid())
      ) {
        const session = JSON.parse(readFileSync(fd, 'utf8'));
        if (unexpiredToken(session.token)) return session.token;
        if (typeof session.refreshToken === 'string') refreshToken = session.refreshToken;
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    // A missing, unreadable or untrusted cache always falls back to sign-in.
  }
  let token;
  if (refreshToken) {
    try {
      const response = await fetch(options.tokenUrl, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5_000),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: options.clientId,
          refresh_token: refreshToken,
        }),
      });
      if (response.ok) {
        const session = await response.json();
        if (unexpiredToken(session.access_token)) {
          token = session.access_token;
          if (typeof session.refresh_token === 'string') refreshToken = session.refresh_token;
        }
      }
    } catch {
      // A refresh is optional. Browser sign-in still works when the cache is stale.
    }
  }
  if (!token) {
    refreshToken = undefined;
    token = await authenticate({
      ...options,
      onRefreshToken: (value) => {
        refreshToken = value;
      },
    });
  }
  if (unexpiredToken(token)) {
    const pending = `${file}-${randomBytes(8).toString('hex')}.tmp`;
    try {
      writeFileSync(pending, JSON.stringify({ token, refreshToken }), { flag: 'wx', mode: 0o600 });
      renameSync(pending, file);
    } catch {
      // Read-only or concurrently removed workspace state does not block this run.
      try {
        rmSync(pending, { force: true });
      } catch {
        /* Cache cleanup is best effort. */
      }
    }
  }
  return token;
}

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const flags = parseFlags(process.argv.slice(2));
  if (flags['sign-out'] === true) {
    const directory = sessionDirectory(root);
    if (directory) {
      for (const entry of readdirSync(directory)) {
        if (/^agentbase-session-[a-f0-9]{64}$/.test(entry))
          rmSync(join(directory, entry), { force: true });
      }
    }
    console.log('Cleared this workspace’s AgentBase sign-in cache.');
    return;
  }
  if (flags.help) {
    console.log(`Usage: pnpm agentbase:import [options]

Deploy pushed source:
  --org=<slug> --environment=<name> --ref=<branch> --expect-commit=<sha>
  --variables=<namespace> --model=<slug> --mcp-listings=<id,id>
  --scope=private|organization --application=<slug> --no-publish
  --scope=private deploys Only me and subscribes the selected Application.
  --resume --subscribe-private --application=<slug> connects an existing Only me import.

Create and connect a developer Application:
  --create-application=<project-slug> --model=<model-slug> [--org=<slug>]
  [--application-listings=<id,id>] [--api-url=<url> --token-url=<url>]
  Add --resume-application only when retrying the same project Application.
  Signs in as you, saves the connection in .env, and verifies the subscriptions.

Set up GitHub and Variables:
  --github-installations | --github-repos --github-installation=<id>
  --github-setup=<name> [--github-org=<owner>] | --github-resume=<id>
  --web-target --github-installation=<id> [--ref=<revision>]
  --list-variables | --create-variables=<name> | --update-variables=<id>
  Use --variable-keys=<KEY,KEY> when creating or updating Variables.
  --variable-env-file=<path> reads selected values from a separate runtime file.
  --web-runtime-vars creates a namespace with runtime-only keys.

Operate a hosted source:
  --status | --mcp-access | --deployments | --runtime=running|stopped
  --resume | --disable-auto-deploy
  --rollback=<deployment-id> --expected-active=<deployment-id>
  Use --acknowledge-sharing only after reviewing the proposed sharing.

Operate an AgentBase web app on DEV or LOCAL:
  --web=list | --web=create --web-name=<name> --github-installation=<id>
  --web=status --web-id=<app-id>
  --web=inspect --web-id=<app-id> [--ref=<branch|tag|sha>]
  --web=rename --web-id=<app-id> --web-name=<name>
  --web=deploy --web-id=<app-id> --web-release=<new-uuid> --expect-commit=<full-sha>
    --environment=Preview|Production --web-variable-groups=<id,id> [--wait|--promote]
  --web=enable-deploy-on-push --web-id=<app-id> --ref=<branch>
    --environment=Preview|Production [--web-variable-groups=<id,id>]
  --web=disable-deploy-on-push --web-id=<app-id>
  --web=cancel --web-id=<app-id> --web-release=<release-id>
  --web=preview|logs --web-id=<app-id> --web-release=<release-id> [--web-log-kind=runtime]
  --web=promote|rollback --web-id=<app-id> --web-release=<release-id> --web-version=<current-version>
  --web=unpublish --web-id=<app-id> --web-version=<current-version>
  --web=add-domain|verify-domain|remove-domain --web-id=<app-id> --web-hostname=<hostname>
    Available only when --web=status reports customDomainsEnabled.

  --sign-out  Clear cached personal sign-in for this workspace.
  --no-open   Print the browser sign-in link instead of opening it.
  --help      Show this help without signing in.`);
    return;
  }
  const envPath = `${root}.env`;
  const env = existsSync(envPath) ? parseEnvFile(readFileSync(envPath, 'utf8')) : {};
  if (flags['create-application'] !== undefined) {
    const slug = flags['create-application'];
    const model = flags.model;
    const listings = flags['application-listings'];
    const listingIds =
      typeof listings === 'string' ? listings.split(',').map((id) => id.trim()) : [];
    if (
      typeof slug !== 'string' ||
      slug.length > 64 ||
      !APPLICATION_SLUG.test(slug) ||
      typeof model !== 'string' ||
      !/^[a-z0-9][a-z0-9_.-]*$/i.test(model) ||
      listings === true ||
      listingIds.some((id) => !LISTING_ID.test(id))
    ) {
      throw new ImportError(
        'Provide an Application slug, a model slug, and valid listing IDs.',
        'Use --create-application=<slug> --model=<slug> [--application-listings=<id,id>].',
      );
    }
    const api = flags['api-url'] ?? env.AGENTBASE_URL;
    const issuer = flags['token-url'] ?? env.AGENTBASE_TOKEN_URL;
    if (
      typeof api !== 'string' ||
      typeof issuer !== 'string' ||
      isPlaceholder(api) ||
      isPlaceholder(issuer)
    ) {
      throw new ImportError(
        'Select the AgentBase installation first.',
        'Pass --api-url and --token-url.',
      );
    }
    const apiUrl = secureAgentBaseUrl(api);
    const tokenUrl = secureAgentBaseUrl(issuer);
    const token = await signInForWorkspace(root, {
      tokenUrl,
      clientId: env.AGENTBASE_MCP_CLIENT_ID || SIGN_IN_CLIENT,
      open: !flags['no-open'],
    });
    const selected = await callTool({
      apiUrl,
      token,
      name: typeof flags.org === 'string' ? 'agentbase.use_organization' : 'agentbase.whoami',
      args: typeof flags.org === 'string' ? { organization: flags.org } : {},
    });
    const organization = selected.body?.organization?.organizationId;
    if (selected.isError || typeof organization !== 'string' || !organization) {
      throw new ImportError(
        'Select your AgentBase organization.',
        'Pass --org=<slug> and sign in.',
      );
    }
    const result = await setupApplication({
      apiUrl,
      token,
      slug,
      model,
      listingIds,
      organization,
      resumeExisting: flags['resume-application'] === true,
      writeConnection: (values) => {
        const current = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
        const text = Object.entries(values).reduce(
          (source, [key, value]) => setEnvValue(source, key, value),
          current,
        );
        const directory = `${root}.precast`;
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        const pending = `${directory}/connection-${randomBytes(8).toString('hex')}.tmp`;
        writeFileSync(pending, text, { mode: 0o600, flag: 'wx' });
        try {
          renameSync(pending, envPath);
        } finally {
          rmSync(pending, { force: true });
        }
        restrictEnvFile(envPath);
      },
    });
    console.log(
      `Connected Application "${slug}" with ${result.subscriptions} active subscription(s).`,
    );
    return;
  }
  if (isPlaceholder(env.AGENTBASE_URL) || isPlaceholder(env.AGENTBASE_TOKEN_URL)) {
    throw new ImportError(
      'This project is not connected to AgentBase yet.',
      'Run `pnpm connect` first.',
    );
  }
  const variableSetup =
    flags['create-variables'] !== undefined || flags['update-variables'] !== undefined;
  const varsEnv =
    variableSetup && typeof flags['variable-env-file'] === 'string'
      ? parseEnvFile(readFileSync(flags['variable-env-file'], 'utf8'))
      : env;
  const variableKeys =
    typeof flags['variable-keys'] === 'string'
      ? [...new Set(flags['variable-keys'].split(',').map((key) => key.trim()))]
      : [];
  if (
    variableSetup &&
    (variableKeys.length === 0 || variableKeys.some((key) => !/^[A-Z_][A-Z0-9_]*$/.test(key)))
  )
    throw new ImportError('Provide valid local variable names.', 'Use --variable-keys=<KEY,KEY>.');
  const missing = variableKeys.filter((key) => isPlaceholder(varsEnv[key]));
  if (variableSetup && missing.length) {
    throw new ImportError(
      `Missing values in .env for ${missing.join(', ')}.`,
      'Set them locally and run again.',
    );
  }
  const discovery =
    flags['list-variables'] ||
    flags['github-installations'] ||
    flags['github-repos'] ||
    flags['github-setup'] ||
    flags['github-resume'];
  const control =
    variableSetup ||
    discovery ||
    flags.status ||
    flags.resume ||
    flags['mcp-access'] ||
    flags['web-target'] ||
    flags.web ||
    flags.deployments ||
    flags.runtime ||
    flags.rollback ||
    flags['disable-auto-deploy'];
  const usesRegisteredWebApp = flags.web !== undefined && flags.web !== 'create';
  const repo =
    variableSetup || discovery || usesRegisteredWebApp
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
  if (
    !control &&
    typeof flags['repo-url'] !== 'string' &&
    (!flags.ref || flags.ref === repo.branch)
  )
    flags['expect-commit'] ??= git(root, 'rev-parse', 'HEAD');
  if (!flags.ref && repo.branch && repo.branch !== 'HEAD') flags.ref = repo.branch;
  const receiptFile = `${root}.precast/hosted-source.json`;
  if (flags.resume && repo.repoUrl && existsSync(receiptFile)) {
    const prior = JSON.parse(readFileSync(receiptFile, 'utf8'));
    const sameRepo = prior.repoDigest === createHash('sha256').update(repo.repoUrl).digest('hex');
    if (sameRepo && !flags.org && !flags.environment) {
      flags.org = prior.organizationId;
      flags.environment = prior.environment;
      flags['expect-commit'] ??= prior.commitSha;
    }
  }

  if (!control && existsSync(`${root}agentbase.import.json`)) {
    const required =
      JSON.parse(readFileSync(`${root}agentbase.import.json`, 'utf8')).requiredEnv ?? [];
    if (required.length && typeof flags.variables !== 'string') {
      console.log(
        `Note: the agents need ${required.join(', ')}. On a first import, name the Variables namespace that holds them with --variables="<name>".`,
      );
    }
  }

  const token = await signInForWorkspace(root, {
    tokenUrl: env.AGENTBASE_TOKEN_URL,
    clientId: env.AGENTBASE_MCP_CLIENT_ID || SIGN_IN_CLIENT,
    open: !flags['no-open'],
  });
  let receipt = {};
  const result = await runImport({
    call: (name, args, org) => callTool({ apiUrl: env.AGENTBASE_URL, token, name, args, org }),
    recordState: (update) => {
      receipt = { ...receipt, ...update };
      const directory = `${root}.precast`;
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      const file = receiptFile;
      const pending = `${file}.${randomBytes(8).toString('hex')}.tmp`;
      writeFileSync(pending, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(pending, file);
    },
    repoUrl: repo.repoUrl,
    flags,
    clientId: env.AGENTBASE_CLIENT_ID,
    setupGithub: (organizationId) =>
      githubSetup({
        apiUrl: env.AGENTBASE_URL,
        token,
        organizationId,
        appName: flags['github-setup'],
        githubOrg: flags['github-org'],
        resumeId: flags['github-resume'],
        open: !flags['no-open'],
      }),
    setupVariables: (organizationId, name, environment, updating) =>
      createVariables({
        apiUrl: env.AGENTBASE_URL,
        token,
        organizationId,
        name,
        namespaceId: updating ? name : undefined,
        environment,
        values: Object.fromEntries(variableKeys.map((key) => [key, varsEnv[key]])),
        runtimeOnly: flags['web-runtime-vars'] === true,
      }),
    log: (line) => console.log(line),
  });
  if (result.published.length || result.privateSubscriptions?.length) {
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
