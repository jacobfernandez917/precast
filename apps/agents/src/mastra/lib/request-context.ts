import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * OBO-1 — carry the calling end user's identity through a turn.
 *
 * AgentBase supports end-user delegation: a caller sends
 * `X-AgentBase-On-Behalf-Of: <subject>` and the platform resolves THAT PERSON'S
 * connected account for a user-mode MCP server. Without it, every MCP call an
 * agent makes runs as the container's own identity — and against a user-mode
 * server that answers `401 mcp_server_authorization_required`, which reaches the
 * operator as "connect your account" for an account that is already connected.
 *
 * The subject is captured once by the auth middleware and read wherever a call
 * goes back out to AgentBase, so it does not have to be threaded through every
 * agent, tool and helper in between. `AsyncLocalStorage` keeps it correct under
 * concurrency: two requests in flight each see their own store.
 *
 * THREE SECURITY PROPERTIES, none of them incidental:
 *
 *  1. **Header only, never a request body.** The header is trustworthy because
 *     AgentBase's proxy sets it, and only for an OBO-enabled Application calling
 *     an agent it hosts. A body field is attacker-controlled — reading a subject
 *     from one would let any caller impersonate any user.
 *  2. **Sent only back to AgentBase.** The outbound wrapper returns early for
 *     any other host. An agent that calls a third-party endpoint must not leak
 *     who its user is to that endpoint.
 *  3. **Absent means absent.** No subject → the header is not sent → behaviour
 *     is exactly as before this existed. No default, no fallback identity.
 */

/** The header AgentBase sets, lowercased — matches `proxy.service.ts`. */
export const ON_BEHALF_OF_HEADER = 'x-agentbase-on-behalf-of';
export const RAYA_USER_DELEGATION_HEADER = 'x-raya-user-delegation';
/** The same signed proof under the product's new name: read when sent, never sent back. */
export const VERSA_USER_DELEGATION_HEADER = 'x-versa-user-delegation';
export const AGENTBASE_CHAIN_HEADER = 'x-agentbase-chain';

export interface RequestContext {
  /** The end-user subject this turn acts for, e.g. `U03A8NAEH39`. */
  onBehalfOf?: string | undefined;
  /** Signed Raya proof and AgentBase chain; opaque and forwarded only to AgentBase. */
  rayaUserDelegation?: string | undefined;
  agentbaseChain?: string | undefined;
  /** A2A text for reading the actual attached document rather than a model's paraphrase. */
  inboundText?: string | undefined;
  /**
   * The card `show_card` drew during this turn, as A2UI messages, waiting for the A2UI middleware
   * to attach it to the reply. Set by the tool, taken once by the middleware.
   */
  pendingCard?: unknown[];
  /** Raya handoffs `hand_off` made during this turn, taken once by the handoff middleware. */
  pendingHandoffs?: Array<{ to: string; request: string }>;
  pendingSlackScaffold?: unknown;
  /** T-504: where the person is writing (Slack DM or channel), a formatting hint only. */
  channel?: { provider: 'slack'; conversation: 'dm' | 'channel' } | undefined;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Run `fn` with a request context visible to everything it awaits. */
export function runWithRequestContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

/**
 * The end-user subject for the current turn, or `undefined` outside one.
 *
 * Exported so a project doing its own bespoke MCP or HTTP call can use the same
 * subject rather than inventing a parallel mechanism — which is what a derived
 * project had to do before this existed.
 */
export function currentOnBehalfOf(): string | undefined {
  return storage.getStore()?.onBehalfOf;
}

export function currentAgentBaseProof(): {
  rayaUserDelegation?: string | undefined;
  agentbaseChain?: string | undefined;
} {
  const store = storage.getStore();
  return {
    rayaUserDelegation: store?.rayaUserDelegation,
    agentbaseChain: store?.agentbaseChain,
  };
}

/** T-504: the channel this turn came from (see lib/channel.ts), or `undefined` on the web. */
export function currentChannel(): RequestContext['channel'] {
  return storage.getStore()?.channel;
}

export function setPendingSlackScaffold(execution: unknown) {
  const store = storage.getStore();
  if (store?.channel?.provider === 'slack') store.pendingSlackScaffold = execution;
}

export function takePendingSlackScaffold() {
  const store = storage.getStore();
  const execution = store?.pendingSlackScaffold;
  if (store) delete store.pendingSlackScaffold;
  return execution;
}

export function currentInboundText(): string {
  return storage.getStore()?.inboundText ?? '';
}

/**
 * Whether this turn comes from a signed-in Raya conversation, the only place a PRD can be attached
 * and a build can run on the person's Raya Computer. A Slack turn is not one (T-509).
 */
export function inRayaConversation(): boolean {
  const proof = currentAgentBaseProof();
  return !!proof.rayaUserDelegation && !!proof.agentbaseChain;
}

const OUTSIDE_RAYA =
  'This works only in a signed-in 917 Versa conversation. Slack and other channels do not pass attachments or Versa Computer access to the agent.';

export function currentRayaScopeKey(): string {
  const proof = currentAgentBaseProof();
  if (!proof.rayaUserDelegation || !proof.agentbaseChain) throw new Error(OUTSIDE_RAYA);
  // Authentication is the proxy's job. Decode its already verified header only
  // to scope storage; a message body never chooses the person or room.
  const claims = z
    .object({
      sub: z.string(),
      org_id: z.string(),
      scope: z.object({ kind: z.enum(['dm', 'team']), id: z.string().min(1) }),
    })
    .parse(
      JSON.parse(
        Buffer.from(proof.rayaUserDelegation.split('.')[1] ?? '', 'base64url').toString('utf8'),
      ),
    );
  // OBO identifies a connected external-service account and can differ from the
  // signed-in Raya subject. Only the verified delegation chooses draft ownership.
  return createHash('sha256')
    .update(JSON.stringify([claims.sub, claims.org_id, claims.scope]))
    .digest('hex');
}

/**
 * Hold a card for the current turn's reply. A later call replaces an earlier one, so an agent that
 * corrects its card sends the corrected one. Returns false outside a request, where no reply will
 * ever pick it up.
 */
export function setPendingCard(messages: unknown[]): boolean {
  const store = storage.getStore();
  if (!store) return false;
  store.pendingCard = messages;
  return true;
}

/** The card waiting for this turn's reply, removed so it can be attached once. */
export function takePendingCard(): unknown[] | undefined {
  const store = storage.getStore();
  const card = store?.pendingCard;
  if (store) delete store.pendingCard;
  return card;
}

/** Capture this request's card slot before an SSE body outlives the middleware call. */
export function pendingCardReader(): () => unknown[] | undefined {
  const store = storage.getStore();
  return () => {
    const card = store?.pendingCard;
    if (store) delete store.pendingCard;
    return card;
  };
}

export type AddHandoffResult = 'added' | 'no_turn' | 'duplicate' | 'full';

/**
 * Hold one handoff for the current turn's reply. One per teammate (the first request wins, as
 * Raya keeps it) and at most `max`, so the tool can tell the model what Raya will not read.
 */
export function addPendingHandoff(
  handoff: { to: string; request: string },
  max: number,
): AddHandoffResult {
  const store = storage.getStore();
  if (!store) return 'no_turn';
  const list = (store.pendingHandoffs ??= []);
  if (list.some((h) => h.to === handoff.to)) return 'duplicate';
  if (list.length >= max) return 'full';
  list.push(handoff);
  return 'added';
}

/** The handoffs waiting for this turn's reply, removed so they are attached once. */
export function takePendingHandoffs(): Array<{ to: string; request: string }> {
  const store = storage.getStore();
  const list = store?.pendingHandoffs ?? [];
  if (store) delete store.pendingHandoffs;
  return list;
}

/**
 * The subject to act as, applying the documented precedence:
 *
 *   explicit input  >  inbound header  >  project-specific source  >  none
 *
 * An explicit argument wins because a tool that was *told* which user to act for
 * is being deliberate. The inbound header comes next because AgentBase vouched
 * for it. A project's own source (a session cookie, a stored mapping) is last
 * because only that project can judge it — and is passed as a thunk so it is
 * never consulted when something more authoritative already answered.
 */
export function resolveOnBehalfOf(options?: {
  explicit?: string;
  projectFallback?: () => string | undefined;
}): string | undefined {
  const explicit = options?.explicit?.trim();
  if (explicit) return explicit;

  const inbound = currentOnBehalfOf();
  if (inbound) return inbound;

  return options?.projectFallback?.()?.trim() || undefined;
}

/**
 * Add the subject to `headers`, but only for a request going to AgentBase.
 *
 * The host check is the whole point — see property 2 above. `base` is the
 * AgentBase origin this container talks to; anything else is a third party.
 */
export function attachOnBehalfOf(
  headers: Headers,
  url: string,
  base: string | undefined,
  subject: string | undefined = currentOnBehalfOf(),
): void {
  if (!base) return;
  try {
    // ORIGIN comparison, not a string prefix: `startsWith(base)` would accept
    // `https://api.agentbase.example.com.evil.com` and hand a user's identity to
    // whoever owns that domain.
    if (new URL(url).origin !== new URL(base).origin) return;
  } catch {
    return; // unparseable → treat as foreign, and send nothing
  }

  if (subject) headers.set(ON_BEHALF_OF_HEADER, subject);
}

/** Attach the signed turn proof only to the exact AgentBase origin. */
export function attachAgentBaseProof(
  headers: Headers,
  url: string,
  base: string | undefined,
): void {
  if (!base) return;
  try {
    if (new URL(url).origin !== new URL(base).origin) return;
  } catch {
    return;
  }
  const proof = currentAgentBaseProof();
  if (proof.rayaUserDelegation) {
    headers.set(RAYA_USER_DELEGATION_HEADER, proof.rayaUserDelegation);
  }
  if (proof.agentbaseChain) headers.set(AGENTBASE_CHAIN_HEADER, proof.agentbaseChain);
}
