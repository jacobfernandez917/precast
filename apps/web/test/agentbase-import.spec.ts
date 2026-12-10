import { describe, expect, it } from 'vitest';
import {
  CALLBACK_PORT,
  ImportError,
  authorizeUrlFrom,
  callTool,
  httpsRepoUrl,
  parseFlags,
  pkcePair,
  repositoryState,
  runImport,
  signInUrl,
} from '../../../scripts/agentbase-import.mjs';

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
