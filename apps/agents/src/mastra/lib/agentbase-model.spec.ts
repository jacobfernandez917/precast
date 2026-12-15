import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENTBASE_CHAIN_HEADER, runWithRequestContext } from './request-context';
import {
  agentBaseMediaFetch,
  gatewayFetch,
  getAgentBaseToken,
  agentBaseIdentityKey,
  isAgentBaseLlmConfigured,
  resetAgentBaseLlmTokenCacheForTests,
  resolveAgentModel,
  resolveLlmBaseUrl,
  resetLlmBaseUrlCacheForTests,
} from './agentbase-model';

const ENV_KEYS = [
  'AGENTBASE_HOSTED',
  'AGENTBASE_LLM_BASE_URL',
  'AGENTBASE_TOKEN_URL',
  'AGENTBASE_LLM_TOKEN_URL',
  'AGENTBASE_CLIENT_ID',
  'AGENTBASE_CLIENT_SECRET',
  'AGENTBASE_CLIENT_ID_EXAMPLE_AGENT',
  'AGENTBASE_CLIENT_SECRET_EXAMPLE_AGENT',
  'AGENTBASE_LLM_CLIENT_ID',
  'AGENTBASE_LLM_CLIENT_SECRET',
  'AGENTBASE_LLM_CLIENT_ID_EXAMPLE_AGENT',
  'AGENTBASE_LLM_CLIENT_SECRET_EXAMPLE_AGENT',
  'AGENTBASE_LLM_MODEL_EXAMPLE_AGENT',
  'AGENTBASE_LLM_MODEL',
  'AGENTBASE_URL',
] as const;
const originalEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV_KEYS) originalEnv[k] = process.env[k];
  resetAgentBaseLlmTokenCacheForTests();
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function setConfig() {
  process.env.AGENTBASE_LLM_BASE_URL = 'https://agentbase.example.com/llm/v1';
  process.env.AGENTBASE_TOKEN_URL =
    'https://keycloak.example.com/realms/agentbase/protocol/openid-connect/token';
  process.env.AGENTBASE_CLIENT_ID_EXAMPLE_AGENT = 'svc-client-id';
  process.env.AGENTBASE_CLIENT_SECRET_EXAMPLE_AGENT = 'svc-client-secret';
  process.env.AGENTBASE_LLM_MODEL_EXAMPLE_AGENT = 'google/gemini-2.5-flash';
}

it('isolates durable service receipts by issuer and agent service client, without secret rotation losing them', () => {
  setConfig();
  const first = agentBaseIdentityKey('example-agent');
  process.env.AGENTBASE_CLIENT_SECRET_EXAMPLE_AGENT = 'rotated-secret';
  expect(agentBaseIdentityKey('example-agent')).toBe(first);
  process.env.AGENTBASE_CLIENT_ID_EXAMPLE_AGENT = 'another-service';
  expect(agentBaseIdentityKey('example-agent')).not.toBe(first);
  process.env.AGENTBASE_CLIENT_ID_EXAMPLE_AGENT = 'svc-client-id';
  process.env.AGENTBASE_TOKEN_URL = 'https://another-issuer.test/token';
  expect(agentBaseIdentityKey('example-agent')).not.toBe(first);
});

describe('resolveAgentModel', () => {
  it('is unconfigured (fails at call time) when not AgentBase-hosted and no account model is set', () => {
    delete process.env.AGENTBASE_HOSTED;
    delete process.env.AGENTBASE_LLM_BASE_URL;
    delete process.env.AGENTBASE_LLM_MODEL_EXAMPLE_AGENT;
    expect((resolveAgentModel('example-agent') as { modelId: string }).modelId).toBe(
      'unconfigured',
    );
  });

  it('stays unconfigured when only the base URL is set but this agent has no model chosen', () => {
    delete process.env.AGENTBASE_HOSTED;
    process.env.AGENTBASE_LLM_BASE_URL = 'https://agentbase.example.com/llm/v1';
    delete process.env.AGENTBASE_LLM_MODEL_EXAMPLE_AGENT;
    expect((resolveAgentModel('example-agent') as { modelId: string }).modelId).toBe(
      'unconfigured',
    );
  });

  it('builds a gateway-backed model when both are set, keyed to this specific agent id', () => {
    setConfig();
    const result = resolveAgentModel('example-agent');
    expect(typeof result).toBe('object');
    expect((result as { modelId: string }).modelId).toBe('google/gemini-2.5-flash');
    expect((result as { provider: string }).provider).toBe('agentbase.chat');
  });

  it('does not use another agent’s env vars (one config per agent id)', () => {
    setConfig(); // only *_EXAMPLE_AGENT is set; not AgentBase-hosted
    delete process.env.AGENTBASE_HOSTED;
    expect((resolveAgentModel('summary-agent') as { modelId: string }).modelId).toBe(
      'unconfigured',
    );
  });

  it('on an AgentBase-hosted container, an unconfigured agent does NOT fall back to the env key', () => {
    process.env.AGENTBASE_HOSTED = '1';
    delete process.env.AGENTBASE_LLM_BASE_URL;
    delete process.env.AGENTBASE_LLM_MODEL_EXAMPLE_AGENT;
    const result = resolveAgentModel('example-agent');
    // The org must set the model in Studio; no env key is consulted.
    expect((result as { modelId: string }).modelId).toBe('unconfigured');
  });

  it('the unconfigured-hosted model fails at CALL time with an actionable message', async () => {
    process.env.AGENTBASE_HOSTED = '1';
    delete process.env.AGENTBASE_LLM_MODEL_EXAMPLE_AGENT;
    const result = resolveAgentModel('example-agent') as unknown as {
      doGenerate: (o: unknown) => Promise<unknown>;
    };
    await expect(
      result.doGenerate({ prompt: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }),
    ).rejects.toThrow(/no model configured|LLM configuration/i);
  });
});

describe('getAgentBaseToken', () => {
  it('throws a clear error when the service credentials are not fully set', async () => {
    delete process.env.AGENTBASE_CLIENT_ID_EXAMPLE_AGENT;
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    await expect(getAgentBaseToken('example-agent')).rejects.toThrow(
      /AGENTBASE_CLIENT_ID_EXAMPLE_AGENT/,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('mints via the standard OAuth2 client_credentials grant, keyed to this agent id', async () => {
    setConfig();
    const fetchSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ access_token: 'jwt-1', expires_in: 1800 }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const token = await getAgentBaseToken('example-agent');

    expect(token).toBe('jwt-1');
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(process.env.AGENTBASE_TOKEN_URL);
    expect(String(init.body)).toContain('client_id=svc-client-id');
    expect(String(init.body)).toContain('client_secret=svc-client-secret');
  });

  it('caches the token and re-mints once near expiry', async () => {
    setConfig();
    vi.useFakeTimers();
    let call = 0;
    const fetchSpy = vi.fn(async () => {
      call += 1;
      return new Response(JSON.stringify({ access_token: `jwt-${call}`, expires_in: 60 }), {
        status: 200,
      });
    });
    vi.stubGlobal('fetch', fetchSpy);

    expect(await getAgentBaseToken('example-agent')).toBe('jwt-1');
    expect(await getAgentBaseToken('example-agent')).toBe('jwt-1');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(45_000); // past (60s - 30s skew)
    expect(await getAgentBaseToken('example-agent')).toBe('jwt-2');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('throws a clear error on a non-ok token response', async () => {
    setConfig();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('invalid_client', { status: 401 })),
    );
    await expect(getAgentBaseToken('example-agent')).rejects.toThrow(/401/);
  });
});

describe('account-level AgentBase credentials (--llm-provider=agentbase)', () => {
  /**
   * AGT-008. The platform injects SUFFIXED per-agent vars when it hosts the
   * container; a developer supplies UNSUFFIXED ones in `.env` so the org's
   * onboarded models are usable from local dev / External, where
   * nothing is injected.
   */
  const ORIGINAL = { ...process.env };
  afterEach(() => {
    process.env = { ...ORIGINAL };
  });

  function clearAgentBase() {
    for (const k of Object.keys(process.env)) {
      if (k.startsWith('AGENTBASE_')) delete process.env[k];
    }
  }

  it('reports configured when the account-level set is complete', () => {
    clearAgentBase();
    process.env.AGENTBASE_LLM_BASE_URL = 'https://api.ab.test/llm/v1';
    process.env.AGENTBASE_TOKEN_URL = 'https://auth.ab.test/token';
    process.env.AGENTBASE_CLIENT_ID = 'cid';
    process.env.AGENTBASE_CLIENT_SECRET = 'secret';
    expect(isAgentBaseLlmConfigured()).toBe(true);
  });

  it('reports NOT configured when a piece is missing', () => {
    clearAgentBase();
    process.env.AGENTBASE_LLM_BASE_URL = 'https://api.ab.test/llm/v1';
    process.env.AGENTBASE_CLIENT_ID = 'cid';
    // no token URL, no secret
    expect(isAgentBaseLlmConfigured()).toBe(false);
  });

  it('uses the account-level model when no per-agent one is injected', () => {
    clearAgentBase();
    process.env.AGENTBASE_LLM_BASE_URL = 'https://api.ab.test/llm/v1';
    process.env.AGENTBASE_TOKEN_URL = 'https://auth.ab.test/token';
    process.env.AGENTBASE_CLIENT_ID = 'cid';
    process.env.AGENTBASE_CLIENT_SECRET = 'secret';
    process.env.AGENTBASE_LLM_MODEL = 'anthropic/claude-sonnet-5';

    const model = resolveAgentModel('example-agent');
    expect((model as { modelId: string }).modelId).toBe('anthropic/claude-sonnet-5');
  });

  it('lets an injected PER-AGENT model win over the account-level one', () => {
    // On a hosted container the org admin's Studio choice must not be
    // overridable by a value someone left in the repo's .env.
    clearAgentBase();
    process.env.AGENTBASE_LLM_BASE_URL = 'https://api.ab.test/llm/v1';
    process.env.AGENTBASE_TOKEN_URL = 'https://auth.ab.test/token';
    process.env.AGENTBASE_CLIENT_ID = 'account-cid';
    process.env.AGENTBASE_CLIENT_SECRET = 'account-secret';
    process.env.AGENTBASE_LLM_MODEL = 'account/model';
    process.env.AGENTBASE_LLM_MODEL_EXAMPLE_AGENT = 'admin/chosen-model';

    const model = resolveAgentModel('example-agent');
    expect(JSON.stringify(model)).toContain('admin/chosen-model');
  });

  it('stays out of the way when nothing AgentBase is set', () => {
    clearAgentBase();
    expect(isAgentBaseLlmConfigured()).toBe(false);
    expect((resolveAgentModel('example-agent') as { modelId: string }).modelId).toBe(
      'unconfigured',
    );
  });
});

/**
 * The rename is only safe because the OLD names keep working. AgentBase injects
 * `AGENTBASE_LLM_CLIENT_ID_<AGENT_ID>` into a hosted container and this repo
 * does not control the injector, so a hosted import must keep authenticating
 * after upgrading. These cases pin that, and the precedence between the four.
 */
describe('credential resolution: canonical names, legacy fallback', () => {
  beforeEach(() => {
    for (const k of ENV_KEYS) delete process.env[k];
    process.env.AGENTBASE_LLM_BASE_URL = 'https://agentbase.example.com/llm/v1';
    process.env.AGENTBASE_LLM_MODEL_EXAMPLE_AGENT = 'google/gemini-2.5-flash';
  });

  async function capturePostedCredentials(): Promise<URLSearchParams> {
    let body = new URLSearchParams();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        body = new URLSearchParams(String(init.body));
        return new Response(JSON.stringify({ access_token: 'jwt', expires_in: 300 }), {
          status: 200,
        });
      }),
    );
    await getAgentBaseToken('example-agent');
    return body;
  }

  it('authenticates from the legacy platform-injected names alone (hosted import, unchanged .env)', async () => {
    process.env.AGENTBASE_LLM_TOKEN_URL = 'https://auth.ab.test/token';
    process.env.AGENTBASE_LLM_CLIENT_ID_EXAMPLE_AGENT = 'injected-id';
    process.env.AGENTBASE_LLM_CLIENT_SECRET_EXAMPLE_AGENT = 'injected-secret';
    const body = await capturePostedCredentials();
    expect(body.get('client_id')).toBe('injected-id');
    expect(body.get('client_secret')).toBe('injected-secret');
  });

  it('authenticates from the canonical names alone', async () => {
    process.env.AGENTBASE_TOKEN_URL = 'https://auth.ab.test/token';
    process.env.AGENTBASE_CLIENT_ID = 'canonical-id';
    process.env.AGENTBASE_CLIENT_SECRET = 'canonical-secret';
    const body = await capturePostedCredentials();
    expect(body.get('client_id')).toBe('canonical-id');
  });

  it('prefers a per-agent value over an account-level one, across naming styles', async () => {
    // The admin's Studio choice (injected, per-agent) must beat whatever the
    // developer left in .env — even now that .env uses the canonical name.
    process.env.AGENTBASE_TOKEN_URL = 'https://auth.ab.test/token';
    process.env.AGENTBASE_CLIENT_ID = 'account-id';
    process.env.AGENTBASE_CLIENT_SECRET = 'account-secret';
    process.env.AGENTBASE_LLM_CLIENT_ID_EXAMPLE_AGENT = 'per-agent-id';
    process.env.AGENTBASE_LLM_CLIENT_SECRET_EXAMPLE_AGENT = 'per-agent-secret';
    const body = await capturePostedCredentials();
    expect(body.get('client_id')).toBe('per-agent-id');
  });

  it('prefers the canonical name over the legacy one at the same specificity', async () => {
    process.env.AGENTBASE_TOKEN_URL = 'https://auth.ab.test/token';
    process.env.AGENTBASE_CLIENT_ID = 'canonical-id';
    process.env.AGENTBASE_CLIENT_SECRET = 'canonical-secret';
    process.env.AGENTBASE_LLM_CLIENT_ID = 'legacy-id';
    process.env.AGENTBASE_LLM_CLIENT_SECRET = 'legacy-secret';
    const body = await capturePostedCredentials();
    expect(body.get('client_id')).toBe('canonical-id');
  });

  it('prefers the canonical token URL, falling back to the injected one', async () => {
    process.env.AGENTBASE_CLIENT_ID = 'id';
    process.env.AGENTBASE_CLIENT_SECRET = 'secret';
    process.env.AGENTBASE_LLM_TOKEN_URL = 'https://legacy.ab.test/token';
    let hit = '';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        hit = String(url);
        return new Response(JSON.stringify({ access_token: 'j', expires_in: 300 }), {
          status: 200,
        });
      }),
    );
    await getAgentBaseToken('example-agent');
    expect(hit).toBe('https://legacy.ab.test/token');

    resetAgentBaseLlmTokenCacheForTests();
    process.env.AGENTBASE_TOKEN_URL = 'https://canonical.ab.test/token';
    await getAgentBaseToken('example-agent');
    expect(hit).toBe('https://canonical.ab.test/token');
  });

  it('reports configured when only legacy account-level names are set', () => {
    process.env.AGENTBASE_LLM_TOKEN_URL = 'https://auth.ab.test/token';
    process.env.AGENTBASE_LLM_CLIENT_ID = 'legacy-id';
    process.env.AGENTBASE_LLM_CLIENT_SECRET = 'legacy-secret';
    expect(isAgentBaseLlmConfigured()).toBe(true);
  });
});

/**
 * Deriving the LLM gateway base (AGT-011).
 *
 * `AGENTBASE_LLM_BASE_URL` was a hand-copied per-model URL. It cannot be a
 * prefix of `AGENTBASE_URL` — the route is
 * `{AGENTBASE_URL}/proxy/llm/<org>/<slug>/v1`, carrying a publisher org and the
 * model's slug — but `agentbase.list_models` returns both, so it is recoverable
 * from the model name already in `AGENTBASE_LLM_MODEL`.
 *
 * The case that must not regress is the HOSTED one: AgentBase injects the base
 * URL, and a hosted service application cannot call the native MCP tools at all
 * (`developer_app_required`). If an injected value were ever ignored in favour
 * of a lookup, every hosted import would break at its first LLM call.
 */
describe('resolveLlmBaseUrl', () => {
  const API = 'https://api.agentbase.test';
  const MODELS = [
    {
      slug: 'sonnet-prod-a1b2',
      modelId: 'claude-sonnet-5',
      provider: 'anthropic',
      orgSlug: 'acme',
    },
    { slug: 'gpt-cheap-c3d4', modelId: 'gpt-5.1', provider: 'openai', orgSlug: 'acme' },
  ];

  function mockRegistry() {
    return vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/token')) {
        return new Response(JSON.stringify({ access_token: 'tok', expires_in: 300 }), {
          status: 200,
        });
      }
      if (url.endsWith('/mcp')) {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: { content: [{ type: 'text', text: JSON.stringify({ items: MODELS }) }] },
          }),
          { status: 200 },
        );
      }
      return new Response('unexpected', { status: 500 });
    });
  }

  function derivable() {
    process.env.AGENTBASE_URL = API;
    process.env.AGENTBASE_TOKEN_URL = 'https://auth.test/token';
    process.env.AGENTBASE_CLIENT_ID = 'cid';
    process.env.AGENTBASE_CLIENT_SECRET = 'secret';
  }

  beforeEach(() => {
    resetLlmBaseUrlCacheForTests();
  });

  it('prefers an INJECTED base URL and never calls the registry', async () => {
    // The hosted path. A lookup here would fail with developer_app_required.
    process.env.AGENTBASE_LLM_BASE_URL = 'https://injected.test/proxy/llm/o/s/v1';
    const spy = mockRegistry();
    vi.stubGlobal('fetch', spy);
    await expect(resolveLlmBaseUrl('example-agent')).resolves.toBe(
      'https://injected.test/proxy/llm/o/s/v1',
    );
    expect(spy).not.toHaveBeenCalled();
  });

  it('derives the per-model route from "<provider>/<model-id>"', async () => {
    derivable();
    process.env.AGENTBASE_LLM_MODEL = 'anthropic/claude-sonnet-5';
    vi.stubGlobal('fetch', mockRegistry());
    await expect(resolveLlmBaseUrl('example-agent')).resolves.toBe(
      `${API}/proxy/llm/acme/sonnet-prod-a1b2/v1`,
    );
  });

  it('also accepts the model slug, or a bare model id', async () => {
    derivable();
    vi.stubGlobal('fetch', mockRegistry());
    process.env.AGENTBASE_LLM_MODEL = 'sonnet-prod-a1b2';
    await expect(resolveLlmBaseUrl('example-agent')).resolves.toContain('/acme/sonnet-prod-a1b2/');
    resetLlmBaseUrlCacheForTests();
    process.env.AGENTBASE_LLM_MODEL = 'gpt-5.1';
    await expect(resolveLlmBaseUrl('example-agent')).resolves.toContain('/acme/gpt-cheap-c3d4/');
  });

  it('caches, so repeated calls hit the registry once', async () => {
    derivable();
    process.env.AGENTBASE_LLM_MODEL = 'anthropic/claude-sonnet-5';
    const spy = mockRegistry();
    vi.stubGlobal('fetch', spy);
    await resolveLlmBaseUrl('example-agent');
    await resolveLlmBaseUrl('example-agent');
    expect(spy.mock.calls.filter(([u]) => String(u).endsWith('/mcp')).length).toBe(1);
  });

  it('names the available models when nothing matches', async () => {
    derivable();
    process.env.AGENTBASE_LLM_MODEL = 'anthropic/does-not-exist';
    vi.stubGlobal('fetch', mockRegistry());
    await expect(resolveLlmBaseUrl('example-agent')).rejects.toThrow(/sonnet-prod-a1b2/);
  });

  it('treats the .env.example placeholder as unconfigured', async () => {
    process.env.AGENTBASE_URL = 'https://api.agentbase.example.com';
    process.env.AGENTBASE_LLM_MODEL = 'anthropic/claude-sonnet-5';
    vi.stubGlobal('fetch', mockRegistry());
    await expect(resolveLlmBaseUrl('example-agent')).rejects.toThrow(/AGENTBASE_URL/);
  });
});

describe('gatewayFetch — the run a model call belongs to (AgentBase T-523)', () => {
  function stubAgentBase() {
    const sent: Array<{ url: string; headers: Headers; redirect: RequestRedirect | undefined }> =
      [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (String(url).includes('/token')) {
          return new Response(JSON.stringify({ access_token: 'jwt-1', expires_in: 1800 }), {
            status: 200,
          });
        }
        sent.push({
          url: String(url),
          headers: new Headers(init?.headers),
          redirect: init?.redirect,
        });
        return new Response('{}', { status: 200 });
      }),
    );
    return sent;
  }

  beforeEach(() => {
    setConfig();
    resetAgentBaseLlmTokenCacheForTests();
    resetLlmBaseUrlCacheForTests();
  });

  it('AGT-065: forwards the chain AgentBase sent with the turn, to the gateway, with the agent token', async () => {
    const sent = stubAgentBase();
    await runWithRequestContext({ agentbaseChain: 'chain-proof' }, () =>
      gatewayFetch('example-agent')('https://agentbase.invalid/llm/v1/chat/completions', {
        method: 'POST',
        body: '{}',
      }),
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe('https://agentbase.example.com/llm/v1/chat/completions');
    expect(sent[0]!.headers.get(AGENTBASE_CHAIN_HEADER)).toBe('chain-proof');
    expect(sent[0]!.headers.get('authorization')).toBe('Bearer jwt-1');
  });

  it.each(['/images/generations', '/videos', '/videos/job_1/content'] as const)(
    'T-533: forwards the run context to the media route %s',
    async (path) => {
      const sent = stubAgentBase();
      await runWithRequestContext({ agentbaseChain: 'media-chain' }, () =>
        agentBaseMediaFetch(
          'example-agent',
          { organizationSlug: 'acme', modelSlug: 'variant-1' },
          path,
        ),
      );
      expect(sent).toHaveLength(1);
      expect(sent[0]?.url).toBe(`https://agentbase.example.com/proxy/llm/acme/variant-1/v1${path}`);
      expect(sent[0]?.headers.get(AGENTBASE_CHAIN_HEADER)).toBe('media-chain');
      expect(sent[0]?.redirect).toBe('error');
    },
  );

  it('T-533: rejects a foreign gateway origin and a media path that escapes its route', async () => {
    const sent = stubAgentBase();
    await expect(gatewayFetch('example-agent')('https://foreign.test/v1')).rejects.toThrow(
      /configured gateway origin/,
    );
    await expect(
      agentBaseMediaFetch(
        'example-agent',
        { organizationSlug: 'acme', modelSlug: 'variant-1' },
        '/videos/../chat',
      ),
    ).rejects.toThrow(/Invalid AgentBase media/);
    expect(sent).toHaveLength(0);
  });

  it('uses the hosted media organization without looking it up in the registry', async () => {
    vi.stubEnv('AGENTBASE_MEDIA_ORG', 'hosted-org');
    try {
      const sent = stubAgentBase();
      await agentBaseMediaFetch('example-agent', { modelSlug: 'image' }, '/images/generations');
      expect(sent.map(({ url }) => url)).toEqual([
        'https://agentbase.example.com/proxy/llm/hosted-org/image/v1/images/generations',
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('AGT-065: outside a turn there is no chain to send, and the call still goes out', async () => {
    const sent = stubAgentBase();
    await gatewayFetch('example-agent')('https://agentbase.invalid/llm/v1/chat/completions', {
      method: 'POST',
      body: '{}',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.headers.get(AGENTBASE_CHAIN_HEADER)).toBeNull();
  });
});
