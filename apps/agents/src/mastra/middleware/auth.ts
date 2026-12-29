import { timingSafeEqual } from 'node:crypto';
import type { AgentCard, SecurityScheme } from '@a2a-js/sdk';
import {
  AGENTBASE_CHAIN_HEADER,
  ON_BEHALF_OF_HEADER,
  RAYA_USER_DELEGATION_HEADER,
  VERSA_USER_DELEGATION_HEADER,
  runWithRequestContext,
  currentRayaScopeKey,
} from '../lib/request-context';
import { resolveAgentMode } from '../lib/agent-mode';
import { sanitizeScaffoldReply } from '../lib/scaffold-reply';
import { capturePrdAttachment } from '../lib/prd-drafts';
import { channelFromMetadata, type ChannelSurface } from '../lib/channel';

/**
 * Mastra Hono middleware with two jobs:
 *
 *  1. **Enforce** a static bearer token (`AGENT_API_TOKEN`) on EVERY Mastra API
 *     route under `/api`. Mastra serves far more than A2A there: tool execution
 *     (`/api/tools/:id/execute`), memory threads and messages, workflows, traces.
 *     Guarding only `/api/a2a` and `/api/agents` once left tools runnable by
 *     anyone who could reach the port. The A2A agent card is the one exception,
 *     because callers read it to learn how to authenticate. When the token is
 *     unset, auth is off (local dev); **in production that open default is
 *     refused at boot**, see `assertAgentApiAuthConfigured()` below.
 *
 *  2. **Capture** the end-user subject (`X-AgentBase-On-Behalf-Of`) into the
 *     request context, so anything calling back to AgentBase during the turn can
 *     act as that person (OBO-1, see lib/request-context.ts). Read from the
 *     HEADER only — never a request body, which the caller controls.
 *
 *  3. **Advertise** that bearer scheme on the A2A agent card when the token is
 *     set. Mastra owns the `/.well-known/:id/agent-card.json` route and emits an
 *     empty `securitySchemes`/`security` ("public agent") with no config hook,
 *     so we augment its response here — declaring the scheme with the official
 *     `@a2a-js/sdk` types for a standards-correct card. Only the *scheme* is
 *     declared; credentials never go in the card (per A2A).
 *
 * Any A2A client (JSON-RPC 2.0) invokes agents at `POST /api/a2a/:agentId` with
 * `Authorization: Bearer <AGENT_API_TOKEN>`; AgentBase injects it when proxying
 * (see docs/INTEGRATION_AGENTBASE.md §7).
 */

/** A2A agent-card discovery path: `/api/.well-known/:agentId/agent-card.json`. */
function isAgentCardPath(path: string): boolean {
  return path.startsWith('/api/.well-known/') && path.endsWith('/agent-card.json');
}

/** Every route under `/api` needs the bearer when `AGENT_API_TOKEN` is set, except the card. */
export function isProtectedPath(path: string): boolean {
  return (path === '/api' || path.startsWith('/api/')) && !isAgentCardPath(path);
}

/** Constant-time comparison, so response timing says nothing about the token. */
function bearerMatches(header: string | undefined, token: string): boolean {
  if (!header) return false;
  const given = Buffer.from(header);
  const wanted = Buffer.from(`Bearer ${token}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

/** The static-bearer scheme this server enforces (A2A / OpenAPI `http`+`bearer`). */
const BEARER_SCHEME: SecurityScheme = {
  type: 'http',
  scheme: 'bearer',
  description: 'Static bearer token; the value must equal the server AGENT_API_TOKEN.',
};

/** Minimal slice of Hono's Context we rely on (avoids a direct `hono` dep). */
interface MinimalContext {
  req: { header: (name: string) => string | undefined; path: string; raw?: Request };
  json: (body: Record<string, unknown>, status: number) => Response;
  res: Response;
}

/**
 * Rewrite the A2A agent-card response to declare the static-bearer security
 * scheme, using the official `@a2a-js/sdk` `AgentCard`/`SecurityScheme` types.
 * Leaves the card untouched if it isn't the expected JSON shape.
 */
async function advertiseBearerOnCard(c: MinimalContext): Promise<void> {
  try {
    const card = (await c.res.clone().json()) as AgentCard;
    if (!card || typeof card !== 'object') return;

    card.securitySchemes = { bearerAuth: BEARER_SCHEME };
    card.security = [{ bearerAuth: [] }];

    const headers = new Headers(c.res.headers);
    headers.delete('content-length'); // body length changed after the rewrite
    c.res = new Response(JSON.stringify(card), { status: c.res.status, headers });
  } catch {
    // Not JSON / unexpected shape — leave the card as Mastra produced it.
  }
}

/**
 * Create the Hono middleware handler. Matches Hono's `MiddlewareHandler`:
 * `(c, next) => Promise<Response | void>`.
 */
export function createAuthMiddleware() {
  return async (c: MinimalContext, next: () => Promise<void>): Promise<Response | void> => {
    const token = process.env.AGENT_API_TOKEN;

    // 1. Enforce the bearer on protected routes (only when a token is configured).
    if (token && isProtectedPath(c.req.path)) {
      if (!bearerMatches(c.req.header('Authorization'), token)) {
        return c.json(
          {
            success: false,
            error: 'Unauthorized',
            message:
              'Missing or invalid bearer token. Provide Authorization: Bearer <AGENT_API_TOKEN>',
          },
          401,
        );
      }
    }

    // 2. Capture the end-user subject for the whole turn. It wraps `next()` so
    // every agent, tool and helper downstream can read it without being handed
    // it explicitly. Absent header → an empty context, and behaviour is
    // unchanged from before OBO existed.
    const onBehalfOf = c.req.header(ON_BEHALF_OF_HEADER)?.trim() || undefined;
    const oldDelegation = c.req.header(RAYA_USER_DELEGATION_HEADER)?.trim() || undefined;
    const newDelegation = c.req.header(VERSA_USER_DELEGATION_HEADER)?.trim() || undefined;
    // Two different proofs could name two people. Refuse rather than choose one.
    if (oldDelegation && newDelegation && oldDelegation !== newDelegation) {
      return c.json(
        {
          success: false,
          error: 'conflicting_request_headers',
          message: `Send ${RAYA_USER_DELEGATION_HEADER} or ${VERSA_USER_DELEGATION_HEADER}, not two different values.`,
        },
        400,
      );
    }
    const rayaUserDelegation = newDelegation ?? oldDelegation;
    const agentbaseChain = c.req.header(AGENTBASE_CHAIN_HEADER)?.trim() || undefined;
    let inboundText: string | undefined;
    let inboundBody: {
      params?: {
        message?: {
          parts?: Array<{ kind?: string; text?: string }>;
          contextId?: string;
          metadata?: Record<string, unknown>;
        };
      };
    } | null = null;
    if (
      resolveAgentMode() === 'scaffold-builder' &&
      c.req.path.startsWith('/api/a2a/') &&
      c.req.raw?.method === 'POST'
    ) {
      const body = (await c.req.raw
        .clone()
        .json()
        .catch(() => null)) as {
        params?: {
          message?: {
            parts?: Array<{ kind?: string; text?: string }>;
            contextId?: string;
            metadata?: Record<string, unknown>;
          };
        };
      } | null;
      inboundBody = body;
      inboundText = body?.params?.message?.parts
        ?.filter((p) => p.kind === 'text' && typeof p.text === 'string')
        .map((p) => p.text)
        .join('\n');
    }
    // T-504: where the person is writing, read from the message metadata AgentBase sends. A
    // formatting hint only, so a body is acceptable here as it never is for identity.
    let channel: ChannelSurface | undefined;
    if (c.req.path.startsWith('/api/a2a/') && c.req.raw?.method === 'POST') {
      const body = (inboundBody ??
        ((await c.req.raw
          .clone()
          .json()
          .catch(() => null)) as typeof inboundBody)) as typeof inboundBody;
      channel = channelFromMetadata(body?.params?.message?.metadata);
    }
    await runWithRequestContext(
      { onBehalfOf, rayaUserDelegation, agentbaseChain, inboundText, channel },
      async () => {
        if (inboundBody?.params?.message && c.req.raw && rayaUserDelegation && agentbaseChain) {
          const identity = 'raya-scaffold:' + currentRayaScopeKey();
          inboundBody.params.message.contextId = identity;
          inboundBody.params.message.metadata = {
            ...inboundBody.params.message.metadata,
            resourceId: identity,
          };
          const headers = new Headers(c.req.raw.headers);
          headers.delete('content-length');
          c.req.raw = new Request(c.req.raw, { headers, body: JSON.stringify(inboundBody) });
          if (process.env.PRECAST_PRD_BUILD_ENABLED === '1') await capturePrdAttachment();
        }
        await next();
      },
    );

    if (
      resolveAgentMode() === 'scaffold-builder' &&
      c.req.path.startsWith('/api/a2a/') &&
      c.res.headers.get('content-type')?.includes('application/json')
    ) {
      const payload = await c.res
        .clone()
        .json()
        .catch(() => null);
      if (payload) {
        const headers = new Headers(c.res.headers);
        headers.delete('content-length');
        c.res = new Response(JSON.stringify(sanitizeScaffoldReply(payload)), {
          status: c.res.status,
          headers,
        });
      }
    }

    // 3. When auth is on, make the agent card advertise the bearer scheme.
    if (token && isAgentCardPath(c.req.path)) {
      await advertiseBearerOnCard(c);
    }
  };
}

/**
 * Pre-configured auth middleware instance for use in the Mastra config.
 */
export const agentAuthMiddleware = createAuthMiddleware();

/**
 * Refuse to boot a PRODUCTION deployment whose agent API is unauthenticated.
 *
 * Unset `AGENT_API_TOKEN` means `/api/a2a/*` and `/api/agents/*` are fully open.
 * That is the right default for local dev and wrong everywhere else — and the
 * failure is invisible: the container is healthy, the agents answer, and anyone
 * who can reach the port can invoke them. Nothing else in the stack notices.
 *
 * So this fails the boot rather than warning. A warning in a deploy log is not a
 * control; it scrolls past. AgentBase injects the token when it hosts the
 * container, so a hosted import satisfies this without doing anything.
 *
 * The escape hatch is deliberate and explicit: a container genuinely running
 * behind a private network can set `ALLOW_UNAUTHENTICATED_AGENT_API=1`. That is
 * greppable, shows intent in review, and cannot happen by forgetting something.
 */
export function assertAgentApiAuthConfigured(env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  if (env.AGENT_API_TOKEN) return;

  if (env.ALLOW_UNAUTHENTICATED_AGENT_API === '1') {
    console.warn(
      '⚠️  Agent API is running UNAUTHENTICATED in production. ' +
        'ALLOW_UNAUTHENTICATED_AGENT_API=1 is set, so this was deliberate — ' +
        'anyone who can reach this port can invoke every agent.',
    );
    return;
  }

  throw new Error(
    'Refusing to start: NODE_ENV=production but AGENT_API_TOKEN is not set, which leaves ' +
      '/api/a2a/* and /api/agents/* open to anyone who can reach this port. ' +
      'Set AGENT_API_TOKEN (AgentBase injects it automatically on a hosted import), or set ' +
      'ALLOW_UNAUTHENTICATED_AGENT_API=1 if this container is genuinely private and you want ' +
      'an open agent API on purpose.',
  );
}
