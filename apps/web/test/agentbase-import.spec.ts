import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  CALLBACK_PORT,
  ImportError,
  authorizeUrlFrom,
  callTool,
  createVariables,
  githubSetup,
  httpsRepoUrl,
  parseFlags,
  pkcePair,
  repositoryState,
  runImport,
  setupApplication,
  signInForWorkspace,
  signInUrl,
} from '../../../scripts/agentbase-import.mjs';

it('reuses only the current workspace and issuer’s live personal sign-in', async () => {
  const root = mkdtempSync(join(tmpdir(), 'import-session-'));
  const token = `header.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 600 })).toString('base64url')}.signature`;
  let count = 0;
  const authenticate = async () => {
    count += 1;
    return token;
  };
  const first = { tokenUrl: 'https://login.example.test/token', clientId: 'agentbase-mcp' };
  try {
    expect(await signInForWorkspace(root, first, authenticate)).toBe(token);
    expect(await signInForWorkspace(root, first, authenticate)).toBe(token);
    expect(count).toBe(1);
    const cache = join(root, '.precast', 'run');
    expect(statSync(join(cache, readdirSync(cache)[0]!)).mode & 0o777).toBe(0o600);
    await signInForWorkspace(root, { ...first, clientId: 'different-client' }, authenticate);
    expect(count).toBe(2);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

describe('managed web deploy and wait', () => {
  const flags = {
    web: 'deploy',
    'web-id': 'test-app',
    'web-release': 'test-release',
    'expect-commit': 'a'.repeat(40),
    environment: 'Production',
  };
  const organization = { organizationId: 'test-org', name: 'Test organization' };

  it('promotes only the requested successful release with the current version', async () => {
    const actions: unknown[] = [];
    let polls = 0;
    const result = await runImport({
      repoUrl: 'https://github.example.test/org/project',
      flags: { ...flags, promote: true },
      sleep: async () => {},
      call: async (
        name: string,
        args: { action: string; releaseId?: string; expectedVersion?: number },
      ) => {
        if (name === 'agentbase.whoami') return { body: { kind: 'person', organization } };
        actions.push(args.action);
        if (args.action === 'status')
          return {
            body: {
              version: 7,
              releases: [
                { id: 'previous-release', status: 'SUCCEEDED' },
                { id: 'test-release', status: ++polls === 1 ? 'BUILDING' : 'SUCCEEDED' },
              ],
            },
          };
        if (args.action === 'promote') {
          expect(args).toMatchObject({ releaseId: 'test-release', expectedVersion: 7 });
          return {
            body: {
              activeReleaseId: 'test-release',
              hostname: 'app-test.agentbase-apps.localhost',
            },
          };
        }
        return { body: { status: 'QUEUED' } };
      },
    });
    expect(actions).toEqual(['deploy', 'status', 'status', 'promote']);
    expect(result.details).toMatchObject({
      activeReleaseId: 'test-release',
      publicUrl: 'https://app-test.agentbase-apps.localhost',
      oauthCallbacks: {
        google: 'https://app-test.agentbase-apps.localhost/api/auth/callback/google',
        microsoft: 'https://app-test.agentbase-apps.localhost/api/auth/callback/microsoft',
      },
    });
  });

  it('reports the canonical status URL and callback addresses when the host provides them', async () => {
    const output: string[] = [];
    const result = await runImport({
      repoUrl: undefined,
      flags: { web: 'status', 'web-id': 'test-app' },
      log: (line) => output.push(line),
      call: async (name: string) =>
        name === 'agentbase.whoami'
          ? { body: { kind: 'person', organization } }
          : {
              body: { hostname: 'managed.example.test', publicUrl: 'https://custom.example.test' },
            },
    });
    expect(result.details).toMatchObject({ publicUrl: 'https://custom.example.test' });
    expect(output.join('\n')).toContain('https://custom.example.test/api/auth/callback/google');
  });

  it('reports the requested build’s log and quits after a failure', async () => {
    const output: string[] = [];
    const actions: string[] = [];
    await expect(
      runImport({
        repoUrl: 'https://github.example.test/org/project',
        flags: { ...flags, wait: true },
        log: (line) => output.push(line),
        call: async (name: string, args: { action: string; releaseId?: string; kind?: string }) => {
          if (name === 'agentbase.whoami') return { body: { kind: 'person', organization } };
          actions.push(args.action);
          if (args.action === 'status')
            return { body: { releases: [{ id: 'test-release', status: 'FAILED' }] } };
          if (args.action === 'logs') {
            expect(args).toMatchObject({ releaseId: 'test-release', kind: 'build' });
            return { body: { log: 'Build failed during compilation.' } };
          }
          return { body: { status: 'QUEUED' } };
        },
      }),
    ).rejects.toThrow('The web build did not succeed.');
    expect(actions).toEqual(['deploy', 'status', 'logs']);
    expect(output).toContain('Build failed during compilation.');
  });
});

/**
 * APP-037: `pnpm agentbase:import` puts the project on AgentBase through AgentBase's own MCP
 * tools, signed in as the person.
 *
 * What must hold: the person signs in themselves (PKCE, loopback callback, no secret); nothing
 * from `.env` but the two addresses and the Application's client id is used, and no value is
 * sent; a second run builds a new version; a sharing refusal stops and shows the list until the
 * person agrees; every refusal is a sentence that says what to do. Exercised with a fake tool
 * caller and a fake `fetch`; nothing leaves the process.
 */
const REPO = 'https://github.com/acme/claims-desk';

it('creates an Application, saves its Precast connection, and resumes subscriptions by slug', async () => {
  const appId = '10000000-0000-4000-8000-000000000001';
  const modelId = '10000000-0000-4000-8000-000000000002';
  const mcpId = '10000000-0000-4000-8000-000000000003';
  const subscribed: string[] = [];
  const connections: Record<string, string>[] = [];
  let created = false;
  let refuseMcp = true;
  const api = 'https://api.agentbase.test';
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).slice(api.length);
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer person-token');
    if (path === '/mcp') {
      expect(JSON.parse(String(init?.body)).params.name).toBe('agentbase.get_model');
      return Response.json({
        result: { content: [{ text: JSON.stringify({ listingId: modelId }) }] },
      });
    }
    expect(init?.redirect).toBe('error');
    if (path === '/developer/apps') {
      expect(JSON.parse(String(init?.body))).toEqual({ name: 'gallygal', slug: 'gallygal' });
      if (created)
        return Response.json({ code: 'slug_already_exists', existingId: appId }, { status: 409 });
      created = true;
      return Response.json({ id: appId }, { status: 201 });
    }
    if (path === `/developer/apps/${appId}/credentials?include_secret=true`) {
      return Response.json({
        clientId: 'app-client',
        clientSecret: 'fixture-secret',
        tokenUrl: 'https://login.agentbase.test/protocol/openid-connect/token',
      });
    }
    expect(path).toBe(`/developer/apps/${appId}/subscriptions`);
    if (init?.method === 'POST') {
      const { listingId } = JSON.parse(String(init.body));
      if (listingId === mcpId && refuseMcp) {
        refuseMcp = false;
        return Response.json({}, { status: 403 });
      }
      subscribed.push(listingId);
      return Response.json({}, { status: 201 });
    }
    return Response.json({
      items: subscribed.map((listingId) => ({ listingId, status: 'ACTIVE' })),
    });
  };
  const options = {
    apiUrl: api,
    token: 'person-token',
    slug: 'gallygal',
    model: 'claude-sonnet',
    listingIds: [mcpId],
    organization: 'org-id',
    writeConnection: (env: Record<string, string>) => {
      connections.push(env);
    },
    fetch,
  };
  await expect(setupApplication(options)).rejects.toThrow('HTTP 403');
  expect(connections[0]).toEqual({
    AGENTBASE_URL: api,
    AGENTBASE_TOKEN_URL: 'https://login.agentbase.test/protocol/openid-connect/token',
    AGENTBASE_CLIENT_ID: 'app-client',
    AGENTBASE_CLIENT_SECRET: 'fixture-secret',
    AGENTBASE_LLM_MODEL: 'claude-sonnet',
  });
  await expect(setupApplication(options)).rejects.toThrow('already has this slug');
  expect(connections).toHaveLength(1);
  await expect(setupApplication({ ...options, resumeExisting: true })).resolves.toEqual({
    applicationId: appId,
    subscriptions: 2,
  });
  expect(subscribed).toEqual([modelId, mcpId]);
});

const AGENT = { id: 'agent-1', slug: 'claims', name: 'Claims', status: 'ACTIVE' };
const SYNCED = {
  importId: 'imp-1',
  status: 'SYNCED',
  building: false,
  commitSha: 'abc12345ff',
  agents: [AGENT],
  buildError: null,
};

type Call = { name: string; args: Record<string, unknown> };

function fakeTools(
  over: Record<
    string,
    (
      args: Record<string, unknown>,
      n: number,
    ) => { isError?: boolean; body: Record<string, unknown> }
  > = {},
) {
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  const defaults: typeof over = {
    'agentbase.whoami': () => ({
      body: {
        kind: 'person',
        name: 'Maria',
        organization: { organizationId: 'org-1', name: 'Acme', slug: 'acme' },
      },
    }),
    'agentbase.use_organization': (a) => ({
      body: {
        organization: {
          organizationId: 'org-2',
          name: String(a.organization),
          slug: String(a.organization),
        },
      },
    }),
    'agentbase.import_agent': () => ({ body: { ...SYNCED, newVersion: false } }),
    'agentbase.get_agent_import': () => ({ body: SYNCED }),
    'agentbase.set_agent_model': () => ({ body: { agentId: AGENT.id } }),
    'agentbase.list_applications': () => ({
      body: {
        items: [
          { id: 'app-1', slug: 'other', clientId: 'someone-else' },
          { id: 'app-2', slug: 'claims-web', clientId: 'client-123' },
        ],
      },
    }),
    'agentbase.publish_agent': () => ({ body: { listingId: 'listing-1', status: 'PUBLISHED' } }),
    'agentbase.subscribe': () => ({ body: { subscribed: true } }),
  };
  const call = async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    counts[name] = (counts[name] ?? 0) + 1;
    const r = (over[name] ?? defaults[name])!(args, counts[name]!);
    return { isError: r.isError === true, body: r.body };
  };
  return { call, calls, names: () => calls.map((c) => c.name) };
}

const run = (tools: ReturnType<typeof fakeTools>, flags: Record<string, string | boolean> = {}) => {
  const lines: string[] = [];
  return runImport({
    call: tools.call,
    repoUrl: REPO,
    flags,
    clientId: 'client-123',
    log: (l: string) => lines.push(l),
    sleep: async () => {},
    pollMs: 0,
  }).then((result: Awaited<ReturnType<typeof runImport>>) => ({ result, lines }));
};

const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as ImportError,
  );

describe('APP-037 pnpm agentbase:import: the Studio walkthrough, through the MCP tools', () => {
  it.each([
    ['hosted_web_release_unreachable', 'readiness endpoint'],
    ['hosted_web_submission_failed', 'new release ID'],
    ['hosted_web_variables_missing', 'required runtime Variables'],
  ])('offers a recovery action when hosted web returns %s', async (error, guidance) => {
    const tools = fakeTools({ 'agentbase.hosted_web': () => ({ isError: true, body: { error } }) });
    const result = await failure(run(tools, { web: 'status', 'web-id': 'web-app' }));
    expect(result?.hint).toContain(guidance);
  });

  it('sends the exact web revision and Variables namespace without importing agents', async () => {
    const tools = fakeTools({
      'agentbase.hosted_web': () => ({ body: { id: 'web-release', status: 'QUEUED' } }),
    });
    const { result } = await run(tools, {
      web: 'deploy',
      'web-id': 'web-app',
      'web-release': 'web-release',
      'expect-commit': 'b'.repeat(40),
      'web-variable-groups': ' preview-namespace, shared-namespace ',
      environment: 'Preview',
    });
    expect(result.published).toEqual([]);
    expect(tools.calls.at(-1)).toEqual({
      name: 'agentbase.hosted_web',
      args: {
        action: 'deploy',
        appId: 'web-app',
        releaseId: 'web-release',
        commit: 'b'.repeat(40),
        environment: 'Preview',
        variableGroupIds: ['preview-namespace', 'shared-namespace'],
      },
    });
    expect(tools.names()).not.toContain('agentbase.import_agent');
  });
  it('inspects a registered app revision and renames the app by ID', async () => {
    const appId = 'registered-app';
    const commit = 'b'.repeat(40);
    const tools = fakeTools({
      'agentbase.hosted_web': (args) => ({
        body:
          args.action === 'inspect' ? { commit, ref: args.ref } : { id: appId, name: args.name },
      }),
    });
    const manage = (flags: Record<string, string>) => run(tools, { 'web-id': appId, ...flags });

    await expect(manage({ web: 'inspect', ref: 'release' })).resolves.toMatchObject({
      result: { details: { commit, ref: 'release' } },
    });
    await manage({ web: 'inspect' });
    await expect(
      manage({ web: 'rename', 'web-name': '  Claims workspace  ' }),
    ).resolves.toMatchObject({
      result: { details: { id: appId, name: 'Claims workspace' } },
    });
    expect((await failure(manage({ web: 'rename', 'web-name': '   ' })))?.hint).toContain(
      '--web-name=<name>',
    );
    expect(
      tools.calls.filter(({ name }) => name === 'agentbase.hosted_web').map(({ args }) => args),
    ).toEqual([
      { action: 'inspect', appId, ref: 'release' },
      { action: 'inspect', appId },
      { action: 'rename', appId, name: 'Claims workspace' },
    ]);
  });

  it('configures and disables push builds for a hosted app', async () => {
    const tools = fakeTools({
      'agentbase.hosted_web': (args) => ({ body: { deployOnPush: args.branch ?? null } }),
    });
    const manage = (args: Record<string, string>) => run(tools, { 'web-id': 'app', ...args });
    const invalid = await failure(manage({ web: 'enable-deploy-on-push', ref: 'release' }));
    expect(invalid?.hint).toContain('--environment=Preview|Production');
    await manage({
      web: 'enable-deploy-on-push',
      ref: 'release',
      environment: 'Production',
      'web-variable-groups': 'first, second',
    });
    await manage({ web: 'disable-deploy-on-push' });
    expect(
      tools.calls.filter(({ name }) => name === 'agentbase.hosted_web').map(({ args }) => args),
    ).toEqual([
      {
        action: 'enable-deploy-on-push',
        appId: 'app',
        branch: 'release',
        environment: 'Production',
        variableGroupIds: ['first', 'second'],
      },
      { action: 'disable-deploy-on-push', appId: 'app' },
    ]);
  });

  it('cancels a queued build, unpublishes the active release, and removes the selected domain', async () => {
    const appId = 'a11a0000-0000-4000-8000-000000000001';
    const queued = 'a11a0000-0000-4000-8000-000000000002';
    const active = 'a11a0000-0000-4000-8000-000000000003';
    const hostname = 'claims.example.com';
    const tools = fakeTools({
      'agentbase.hosted_web': (args) => {
        switch (args.action) {
          case 'status':
            return { body: { id: appId, version: 3, activeReleaseId: active } };
          case 'cancel':
            return { body: { id: queued, status: 'CANCELLED' } };
          case 'unpublish':
            return args.expectedVersion === 3
              ? { body: { id: appId, version: 4, activeReleaseId: null } }
              : { isError: true, body: { error: 'hosted_web_publication_conflict' } };
          case 'remove-domain':
            return { body: { hostname, removed: true } };
          default:
            throw new Error(`Unexpected action ${String(args.action)}`);
        }
      },
    });
    const manage = (args: Record<string, string>) => run(tools, { 'web-id': appId, ...args });
    const read = await manage({ web: 'status' });
    await expect(manage({ web: 'cancel', 'web-release': queued })).resolves.toMatchObject({
      result: { details: { id: queued, status: 'CANCELLED' }, published: [] },
    });
    const stale = await failure(manage({ web: 'unpublish', 'web-version': '2' }));
    expect(stale?.hint).toContain('Run --web=status');
    await expect(
      manage({ web: 'unpublish', 'web-version': String(read.result.details.version) }),
    ).resolves.toMatchObject({ result: { details: { activeReleaseId: null, version: 4 } } });
    await expect(manage({ web: 'remove-domain', 'web-hostname': hostname })).resolves.toMatchObject(
      {
        result: { details: { hostname, removed: true }, published: [] },
      },
    );
    expect(
      tools.calls.filter(({ name }) => name === 'agentbase.hosted_web').map(({ args }) => args),
    ).toEqual([
      { action: 'status', appId },
      { action: 'cancel', appId, releaseId: queued },
      { action: 'unpublish', appId, expectedVersion: 2 },
      { action: 'unpublish', appId, expectedVersion: 3 },
      { action: 'remove-domain', appId, hostname },
    ]);
  });

  it('rejects missing action inputs and malformed versions before a hosted web mutation', async () => {
    const tools = fakeTools();
    for (const version of [true, '', '-1', '1.2', '9007199254740992']) {
      const err = await failure(run(tools, { web: 'unpublish', 'web-version': version }));
      expect(err?.hint).toContain('--web-version=<current-version>');
    }
    const cancel = await failure(run(tools, { web: 'cancel', 'web-release': true }));
    expect(cancel?.hint).toContain('--web-release=<release-id>');
    const remove = await failure(run(tools, { web: 'remove-domain', 'web-hostname': true }));
    expect(remove?.hint).toContain('--web-hostname=<hostname>');
    expect(tools.names()).not.toContain('agentbase.hosted_web');
  });

  it('imports, publishes each agent and subscribes the Application this project is connected with', async () => {
    const tools = fakeTools();
    const { result, lines } = await run(tools, {
      variables: 'Claims Desk, Shared',
      model: 'lab-model',
      ref: 'develop',
    });
    expect(tools.names()).toEqual([
      'agentbase.whoami',
      'agentbase.import_agent',
      'agentbase.list_applications',
      'agentbase.publish_agent',
      'agentbase.subscribe',
    ]);
    expect(tools.calls[1]!.args).toEqual({
      repoUrl: REPO,
      environment: 'Production',
      ref: 'develop',
      model: 'lab-model',
      variables: ['Claims Desk', 'Shared'],
    });
    expect(tools.calls[3]!.args).toEqual({ agent: 'agent-1' });
    expect(tools.calls[4]!.args).toEqual({ listingId: 'listing-1', application: 'app-2' });
    expect(result.published).toEqual([{ agent: 'Claims', slug: 'claims', listingId: 'listing-1' }]);
    expect(lines.join('\n')).toMatch(/Signed in as Maria, in Acme/);
  });

  it('waits for a build that outlasts the call, and a second run sets the model again only when asked', async () => {
    const tools = fakeTools({
      'agentbase.import_agent': () => ({
        body: {
          importId: 'imp-1',
          status: 'BUILDING',
          building: true,
          newVersion: true,
          agents: [],
        },
      }),
      'agentbase.get_agent_import': (_a, n) => ({
        body: n < 3 ? { status: 'BUILDING', building: true, agents: [] } : SYNCED,
      }),
    });
    await run(tools, { model: 'lab-model' });
    expect(tools.names().filter((n) => n === 'agentbase.get_agent_import')).toHaveLength(3);
    expect(tools.calls.find((c) => c.name === 'agentbase.set_agent_model')!.args).toEqual({
      agent: 'agent-1',
      model: 'lab-model',
    });

    const plain = fakeTools({
      'agentbase.import_agent': () => ({ body: { ...SYNCED, newVersion: true } }),
    });
    await run(plain);
    expect(plain.names()).not.toContain('agentbase.set_agent_model');
  });

  it('a failed build stops before publishing and repeats what AgentBase says to do', async () => {
    const tools = fakeTools({
      'agentbase.import_agent': () => ({
        body: {
          status: 'FAILED',
          building: false,
          buildError: 'import_env_unsettled: DATABASE_URL',
          next: 'Set the missing environment variables in Studio.',
          agents: [],
        },
      }),
    });
    const err = await failure(run(tools));
    expect(err).toBeInstanceOf(ImportError);
    expect(err!.message).toMatch(/FAILED: import_env_unsettled: DATABASE_URL/);
    expect(err!.hint).toMatch(/Studio/);
    expect(tools.names()).not.toContain('agentbase.publish_agent');
  });

  it('a sharing refusal shows what would be shared, exits 2, and is acknowledged only by the flag', async () => {
    const refuse = fakeTools({
      'agentbase.publish_agent': (a) =>
        a.acknowledgeSharing === true
          ? { body: { listingId: 'listing-1' } }
          : {
              isError: true,
              body: {
                code: 'listing_sharing_unacknowledged',
                items: [{ label: 'Claims API key' }],
              },
            },
    });
    const err = await failure(run(refuse));
    expect(err!.exitCode).toBe(2);
    expect(err!.message).toContain('Claims API key');
    expect(err!.hint).toContain('--acknowledge-sharing');
    expect(refuse.names()).not.toContain('agentbase.subscribe');
    const { result } = await run(refuse, { 'acknowledge-sharing': true });
    expect(result.published).toHaveLength(1);
  });

  it('every refusal is a sentence that says what to do', async () => {
    const cases: Array<[string, string, RegExp]> = [
      ['agentbase.import_agent', 'permission_denied', /builder/],
      ['agentbase.import_agent', 'not_your_agent', /someone else/],
      ['agentbase.import_agent', 'env_group_not_found', /Variables/],
      ['agentbase.import_agent', 'application_token_required', /Studio import/],
      ['agentbase.subscribe', 'application_required', /--application/],
      ['agentbase.subscribe', 'developer_account_required', /Applications page/],
    ];
    for (const [tool, code, hint] of cases) {
      const err = await failure(
        run(fakeTools({ [tool]: () => ({ isError: true, body: { error: code } }) })),
      );
      expect(err!.message).toContain(code);
      expect(err!.hint).toMatch(hint);
    }
    const undecided = fakeTools({
      'agentbase.whoami': () => ({
        body: { kind: 'person', organization: null, organizations: 2 },
      }),
    });
    expect((await failure(run(undecided)))!.hint).toMatch(/--org/);
    const chosen = fakeTools({
      'agentbase.whoami': () => ({
        body: { kind: 'person', organization: null, organizations: 2 },
      }),
    });
    const { lines } = await run(chosen, { org: 'beta' });
    expect(chosen.calls[1]).toEqual({
      name: 'agentbase.use_organization',
      args: { organization: 'beta' },
    });
    expect(lines[0]).toMatch(/in beta/);
    const app = fakeTools({ 'agentbase.whoami': () => ({ body: { kind: 'application' } }) });
    expect((await failure(run(app)))!.hint).toMatch(/Sign in as yourself/);
  });

  it('--status reads the import and changes nothing; --no-publish stops after the build', async () => {
    const tools = fakeTools();
    const { result } = await run(tools, { status: true });
    expect(tools.names()).toEqual(['agentbase.whoami', 'agentbase.get_agent_import']);
    expect(result.status).toBe('SYNCED');
    const built = fakeTools();
    await run(built, { 'no-publish': true });
    expect(built.names()).toEqual(['agentbase.whoami', 'agentbase.import_agent']);
  });

  it('waits for the private listing and subscribes the configured Application without publishing', async () => {
    const tools = fakeTools({
      'agentbase.get_agent_visibility': (_args, n) => ({
        body: { scope: 'private', privateListingId: n === 1 ? null : 'private-listing' },
      }),
      'agentbase.list_subscriptions': () => ({
        body: { items: [{ listingId: 'private-listing', status: 'ACTIVE' }] },
      }),
    });
    const { result } = await run(tools, { scope: 'private' });
    expect(tools.calls.find(({ name }) => name === 'agentbase.import_agent')?.args).toMatchObject({
      accessScope: 'private',
    });
    expect(tools.names().filter((name) => name === 'agentbase.get_agent_visibility')).toHaveLength(
      2,
    );
    expect(tools.names()).not.toContain('agentbase.publish_agent');
    expect(tools.calls.find(({ name }) => name === 'agentbase.subscribe')?.args).toEqual({
      listingId: 'private-listing',
      application: 'app-2',
    });
    expect(result.privateSubscriptions).toEqual([
      { agent: 'Claims', slug: 'claims', listingId: 'private-listing' },
    ]);
  });

  it('resumes an Only me import using its creator catalogue on older AgentBase builds', async () => {
    const tools = fakeTools({
      'agentbase.get_agent_visibility': () => ({ body: { scope: 'private' } }),
      'agentbase.get_agent': () => ({
        body: {
          listingId: 'private-listing',
          agentCardUrl: 'https://api.agentbase.test/proxy/a2a/acme/claims/.well-known/agent.json',
        },
      }),
      'agentbase.list_subscriptions': () => ({
        body: { items: [{ listingId: 'private-listing', status: 'ACTIVE' }] },
      }),
    });
    await run(tools, { resume: true, 'subscribe-private': true, application: 'claims-web' });
    expect(tools.names()).not.toContain('agentbase.import_agent');
    expect(tools.names()).not.toContain('agentbase.publish_agent');
    expect(tools.calls.find(({ name }) => name === 'agentbase.subscribe')?.args).toEqual({
      listingId: 'private-listing',
      application: 'claims-web',
    });
  });

  it('refuses to subscribe a shared agent through the private setup path', async () => {
    const tools = fakeTools({
      'agentbase.get_agent_visibility': () => ({ body: { scope: 'organization' } }),
    });
    await expect(run(tools, { scope: 'private' })).rejects.toThrow('not Only me');
    expect(tools.names()).not.toContain('agentbase.subscribe');
    expect(tools.names()).not.toContain('agentbase.publish_agent');
  });

  it('reports an unverified subscription instead of reporting a connected private agent', async () => {
    const tools = fakeTools({
      'agentbase.get_agent_visibility': () => ({
        body: { scope: 'private', privateListingId: 'private-listing' },
      }),
      'agentbase.list_subscriptions': () => ({
        body: { items: [{ listingId: 'private-listing', status: 'SUSPENDED' }] },
      }),
    });
    await expect(run(tools, { scope: 'private' })).rejects.toThrow(
      'verify all private subscriptions',
    );
    expect(tools.names()).not.toContain('agentbase.publish_agent');
  });

  it('signs in with PKCE on the loopback callback and no secret', () => {
    const tokenUrl = 'https://kc.agentbase.test/realms/agentbase/protocol/openid-connect/token';
    expect(authorizeUrlFrom(tokenUrl)).toBe(
      'https://kc.agentbase.test/realms/agentbase/protocol/openid-connect/auth',
    );
    expect(authorizeUrlFrom('https://studio.agentbase.test')).toBeNull();
    const pair = pkcePair('a-fixed-verifier-for-the-test-0123456789abcdef');
    expect(pair.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const url = new URL(
      signInUrl({
        authorizeUrl: authorizeUrlFrom(tokenUrl)!,
        challenge: pair.challenge,
        state: 's1',
      }),
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'agentbase-mcp',
      redirect_uri: `http://localhost:${CALLBACK_PORT}/callback`,
      scope: 'openid',
      code_challenge: pair.challenge,
      code_challenge_method: 'S256',
      state: 's1',
    });
    expect(url.toString()).not.toMatch(/secret|verifier=/);
  });

  it('sends the tool call as the person and turns an old AgentBase or a refused sign-in into a sentence', async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const fetch = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return reply({
        result: { isError: false, content: [{ text: JSON.stringify({ importId: 'imp-1' }) }] },
      });
    }) as unknown as typeof globalThis.fetch;
    const out = await callTool({
      apiUrl: 'https://api.agentbase.test/',
      token: 'tok',
      name: 'agentbase.get_agent_import',
      args: { repoUrl: REPO },
      fetch,
    });
    expect(out).toEqual({ isError: false, body: { importId: 'imp-1' } });
    expect(seen[0]!.url).toBe('https://api.agentbase.test/mcp');
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(JSON.parse(String(seen[0]!.init.body)).params).toEqual({
      name: 'agentbase.get_agent_import',
      arguments: { repoUrl: REPO },
    });

    const old = (async () =>
      reply({
        error: { code: -32601, message: 'Unknown native tool' },
      })) as unknown as typeof globalThis.fetch;
    expect(
      (await failure(
        callTool({
          apiUrl: 'https://a.test',
          token: 't',
          name: 'agentbase.import_agent',
          fetch: old,
        }),
      ))!.hint,
    ).toMatch(/Studio import/);
    const denied = (async () => reply({}, 401)) as unknown as typeof globalThis.fetch;
    expect(
      (await failure(
        callTool({ apiUrl: 'https://a.test', token: 't', name: 'agentbase.whoami', fetch: denied }),
      ))!.message,
    ).toMatch(/refused the sign-in/);
  });

  it('reads the repository AgentBase can fetch, without a credential in the URL, and notices unpushed work', () => {
    expect(httpsRepoUrl('git@github.com:acme/claims-desk.git')).toBe(REPO);
    expect(httpsRepoUrl('ssh://git@github.com/acme/claims-desk.git')).toBe(REPO);
    expect(httpsRepoUrl('https://user:token-value@github.com/acme/claims-desk.git')).toBe(REPO);
    expect(httpsRepoUrl('/srv/git/claims.git')).toBeNull();
    const answers: Record<string, string> = {
      'remote get-url origin': 'git@github.com:acme/claims-desk.git',
      'status --porcelain': ' M a.ts',
      'rev-list --count @{upstream}..HEAD': '0',
      'rev-parse --abbrev-ref HEAD': 'develop',
    };
    const git = (_root: string, ...args: string[]) => answers[args.join(' ')]!;
    expect(repositoryState('/x', git)).toEqual({
      repoUrl: REPO,
      branch: 'develop',
      dirty: true,
      unpushed: false,
    });
    const none = () => {
      throw new Error('no remote');
    };
    expect(() => repositoryState('/x', none)).toThrow(/no `origin` remote/);
    expect(parseFlags(['--status', '--variables=Claims Desk', 'ignored'])).toEqual({
      status: true,
      variables: 'Claims Desk',
    });
  });
});

describe('APP-038 hosted source lifecycle through an HTTP MCP simulation', () => {
  it('discovers an installed private repository, waits for the build, verifies grants, and operates the same deployment', async () => {
    const installation = 'ffffffff-0000-4000-8000-000000000001';
    const activeMcp = 'ffffffff-0000-4000-8000-000000000002';
    const approvalMcp = 'ffffffff-0000-4000-8000-000000000003';
    const variableWrite: { org?: string; body?: unknown } = {};
    const syntheticValue = 'postgresql://fixture:synthetic@db.example.invalid/project';
    let runtimeState = 'RUNNING';
    let desired = [activeMcp, approvalMcp];
    let built = false;
    const fixture = fakeTools({
      'agentbase.list_agent_import_github_installations': () => ({
        body: { items: [{ id: installation, accountLogin: 'acme' }] },
      }),
      'agentbase.list_agent_import_github_repos': (args) => ({
        body: { items: args.installationId === installation ? [{ url: REPO, private: true }] : [] },
      }),
      'agentbase.get_agent_import': () =>
        built
          ? { body: { ...SYNCED, runtimeState } }
          : { isError: true, body: { error: 'source_import_not_found' } },
      'agentbase.import_agent': () => {
        built = true;
        return { body: { ...SYNCED, building: true, status: 'BUILDING' } };
      },
      'agentbase.get_agent_import_mcp_access': () => ({
        body: {
          mcpListingIds: desired.filter((id) => id === activeMcp),
          requestedListingIds: desired.filter((id) => id === approvalMcp),
        },
      }),
      'agentbase.set_agent_import_mcp_access': (args) => {
        desired = args.mcpListingIds as string[];
        return { body: { granted: [], revoked: [activeMcp], requested: [], failed: [] } };
      },
      'agentbase.list_agent_import_deployments': () => ({
        body: { items: [{ active: true, commitSha: SYNCED.commitSha }] },
      }),
      'agentbase.set_agent_import_runtime': (args) => {
        runtimeState = String(args.state).toUpperCase();
        return { body: { ...SYNCED, runtimeState } };
      },
    });
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST' || req.headers.authorization !== 'Bearer simulated-person') {
        res.writeHead(401).end();
        return;
      }
      let request = '';
      for await (const part of req) request += String(part);
      if (req.url === '/env-groups') {
        variableWrite.org = String(req.headers['x-org-id']);
        variableWrite.body = JSON.parse(request);
        res
          .writeHead(201, { 'content-type': 'application/json' })
          .end(JSON.stringify({ id: 'namespace-1', vars: [{ valuePreview: '••••••••' }] }));
        return;
      }
      if (req.url !== '/mcp') {
        res.writeHead(404).end();
        return;
      }
      const rpc = JSON.parse(request);
      const r = await fixture.call(rpc.params.name, rpc.params.arguments);
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id,
          result: { isError: r.isError, content: [{ type: 'text', text: JSON.stringify(r.body) }] },
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing fixture address');
      const log: string[] = [];
      const apiUrl = `http://127.0.0.1:${address.port}`;
      const execute = (flags: Record<string, string | boolean>) =>
        runImport({
          call: (name: string, args: Record<string, unknown>) =>
            callTool({
              apiUrl,
              token: 'simulated-person',
              name,
              args,
            }),
          repoUrl: REPO,
          flags,
          log: (line: string) => log.push(line),
          pollMs: 0,
          setupVariables: (organizationId, name, environment) =>
            createVariables({
              apiUrl,
              token: 'simulated-person',
              organizationId,
              name,
              environment,
              values: { DATABASE_URL: syntheticValue },
            }),
        });
      await expect(
        execute({
          'create-variables': 'Claims Desk',
          org: 'pilot',
          environment: 'Staging',
        }),
      ).resolves.toMatchObject({
        details: { id: 'namespace-1', name: 'Claims Desk', environment: 'Staging' },
      });
      expect(variableWrite).toEqual({
        org: 'org-2',
        body: {
          name: 'Claims Desk',
          environments: ['Staging'],
          vars: [
            {
              name: 'DATABASE_URL',
              value: syntheticValue,
              environment: 'Staging',
              isSecret: true,
              scope: 'both',
            },
          ],
        },
      });
      expect(log).toContain('Namespace ID: namespace-1');
      expect(log.join('\n')).not.toContain(syntheticValue);
      expect(JSON.stringify(fixture.calls)).not.toContain(syntheticValue);
      await expect(execute({ 'github-installations': true })).resolves.toMatchObject({
        details: { items: [{ id: installation }] },
      });
      await expect(
        execute({ 'github-repos': true, 'github-installation': installation }),
      ).resolves.toMatchObject({
        details: { items: [{ url: REPO, private: true }] },
      });
      await expect(
        execute({
          scope: 'private',
          'no-publish': true,
          model: 'lab-model',
          'github-installation': installation,
          'mcp-listings': `${activeMcp},${approvalMcp}`,
        }),
      ).resolves.toMatchObject({ import: { commitSha: SYNCED.commitSha }, published: [] });
      expect(
        fixture.calls.find(({ name }) => name === 'agentbase.import_agent')?.args,
      ).toMatchObject({
        accessScope: 'private',
        githubInstallationId: installation,
        model: 'lab-model',
        mcpListingIds: [activeMcp, approvalMcp],
      });
      expect(log.join('\n')).toContain(`awaiting publisher approval: ${approvalMcp}`);
      await expect(execute({ deployments: true })).resolves.toMatchObject({
        details: { items: [{ active: true, commitSha: SYNCED.commitSha }] },
      });
      await expect(execute({ runtime: 'stopped' })).resolves.toMatchObject({
        import: { runtimeState: 'STOPPED' },
      });
      await expect(execute({ runtime: 'running' })).resolves.toMatchObject({
        import: { runtimeState: 'RUNNING' },
      });
      await expect(execute({ 'mcp-access': true, 'mcp-listings': '' })).resolves.toMatchObject({
        details: { revoked: [activeMcp] },
      });
      await expect(execute({ 'mcp-access': true })).resolves.toMatchObject({
        details: { mcpListingIds: [], requestedListingIds: [] },
      });
      expect(fixture.names()).not.toContain('agentbase.publish_agent');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});

describe('T-536 scaffold recovery and setup', () => {
  it('prints lifecycle help before requiring a connected project', () => {
    const project = mkdtempSync(join(tmpdir(), 'precast-import-help-'));
    try {
      const scripts = join(project, 'scripts');
      cpSync(new URL('../../../scripts', import.meta.url), scripts, { recursive: true });
      const help = execFileSync(
        process.execPath,
        [join(scripts, 'agentbase-import.mjs'), '--help'],
        {
          cwd: project,
          encoding: 'utf8',
          timeout: 3000,
        },
      );
      expect(help).toContain('--github-setup');
      expect(help).toContain('--update-variables');
      expect(help).toContain('--rollback');
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
  it('opens the GitHub consent form on loopback for a new connection and resumes its exact ID', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const requests: Array<{ url: string; method: string | undefined; body: unknown }> = [];
    const manifestFetch = (async (url, options) => {
      requests.push({
        url: String(url),
        method: options?.method,
        body: JSON.parse(String(options?.body)),
      });
      return new Response(
        JSON.stringify({
          id,
          postUrl: 'https://github.com/organizations/acme/settings/apps/new?state=fixture',
          manifest: { name: 'Claims Agent', public: false },
        }),
      );
    }) as typeof fetch;
    const open = async (resumeId?: string) => {
      const pages: Promise<string>[] = [];
      const result = await githubSetup({
        apiUrl: 'https://agentbase.example.test',
        token: 'fixture',
        organizationId: 'organization-id',
        appName: 'Claims Agent',
        githubOrg: 'acme',
        resumeId,
        open: false,
        fetch: manifestFetch,
        log: (line: string) => {
          const url = line.split('\n')[1]?.trim();
          if (url) pages.push(fetch(url).then((response) => response.text()));
        },
      });
      expect(result).toEqual({ id });
      const [page] = await Promise.all(pages);
      expect(page).toContain(
        'action="https://github.com/organizations/acme/settings/apps/new?state=fixture"',
      );
      expect(page).toContain('&quot;public&quot;:false');
    };
    await open();
    await open(id);
    expect(requests.map(({ url, body }) => ({ url, body }))).toEqual([
      {
        url: 'https://agentbase.example.test/source-imports/github/apps',
        body: { name: 'Claims Agent', githubOrg: 'acme' },
      },
      { url: `https://agentbase.example.test/source-imports/github/apps/${id}/resume`, body: {} },
    ]);
  });

  it('writes only the chosen environment keys on an existing namespace', async () => {
    const namespaceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const transport = (async (url, options) => {
      expect(String(url)).toMatch(new RegExp(`/env-groups/${namespaceId}/values$`));
      expect(options?.method).toBe('PATCH');
      expect(JSON.parse(String(options?.body))).toEqual({
        environment: 'Staging',
        vars: [{ name: 'DATABASE_URL', value: 'synthetic' }],
      });
      return new Response(
        JSON.stringify({ id: namespaceId, name: 'Claims', environment: 'Staging' }),
      );
    }) as typeof fetch;
    await expect(
      createVariables({
        apiUrl: 'https://agentbase.example.test',
        token: 'fixture',
        organizationId: 'org',
        name: namespaceId,
        namespaceId,
        environment: 'Staging',
        values: { DATABASE_URL: 'synthetic' },
        fetch: transport,
      }),
    ).resolves.toEqual({ id: namespaceId, name: 'Claims', environment: 'Staging' });
  });

  it('resumes publication against an existing commit and rejects a changed commit before publishing', async () => {
    const tools = fakeTools();
    await run(tools, { resume: true, 'expect-commit': SYNCED.commitSha });
    expect(tools.names()).not.toContain('agentbase.import_agent');
    expect(tools.names()).toContain('agentbase.subscribe');
    const changed = fakeTools();
    await expect(run(changed, { resume: true, 'expect-commit': 'wrong' })).rejects.toThrow(
      /different commit/,
    );
    expect(changed.names()).not.toContain('agentbase.publish_agent');
  });

  it('verifies rollback switched the active commit without publishing or rebuilding another source', async () => {
    const prior = { id: 'prior', status: 'SUCCEEDED', commitSha: 'old-commit', active: false };
    let rolledBack = false;
    const tools = fakeTools({
      'agentbase.list_agent_import_deployments': () => ({
        body: {
          items: [
            rolledBack
              ? { ...prior, active: true }
              : { id: 'current', status: 'SUCCEEDED', active: true },
            prior,
          ],
        },
      }),
      'agentbase.rollback_agent_import': (args) => {
        expect(args).toEqual({
          importId: SYNCED.importId,
          deploymentId: 'prior',
          expectedActiveDeploymentId: 'current',
        });
        rolledBack = true;
        return { body: { ...SYNCED, commitSha: 'old-commit' } };
      },
    });
    await expect(run(tools, { rollback: 'prior', 'expected-active': 'outdated' })).rejects.toThrow(
      /changed/,
    );
    expect(rolledBack).toBe(false);
    const result = await run(tools, { rollback: 'prior', 'expected-active': 'current' });
    expect(result.result).toMatchObject({ import: { commitSha: 'old-commit' }, published: [] });
    expect(tools.names()).not.toContain('agentbase.publish_agent');
    expect(tools.names()).not.toContain('agentbase.import_agent');
  });
});
