import {
  a2aWireFromHeader,
  a2uiAgentCardExtension,
  a2uiDataPart,
  A2UI_EXTENSION_URI,
  attachPartToReply,
  clientAcceptsCatalog,
  prepareInboundMessage,
  SHOW_CARD_TOOL,
} from '@precast/a2ui';
import { takePendingCard, pendingCardReader } from '../lib/request-context';
import { resolveAgentMode } from '../lib/agent-mode';
import { sanitizeScaffoldReply } from '../lib/scaffold-reply';

/**
 * A2UI for Mastra's A2A server, which has no hook for either half of it:
 *
 *  1. **Inbound.** Mastra fails the whole turn on any `data` part ("Data parts are not supported
 *     in core messages", still true in 1.78), and an A2UI button press arrives as one. A press with
 *     no text of its own becomes a text message; every other data part is dropped. AgentBase does
 *     the same in its proxy, so this matters most on the direct transport.
 *  2. **Outbound.** `show_card` holds a card in the request context; after Mastra answers, the card
 *     is appended to the reply as one `application/a2ui+json` data part, in the form the caller's
 *     A2A version expects (0.3 or 1.0, from `A2A-Version`).
 *  3. **Discovery.** An agent whose card lists the `show_card` skill also lists the A2UI
 *     extension, so a client knows to send its capabilities.
 *
 * Must run INSIDE the auth middleware: it reads the per-request store that one opens.
 *
 * Covers `message/send` and the terminal Task in `message/stream`. Text deltas pass
 * through immediately; only the terminal frame receives the request's card.
 */

/** Minimal slice of Hono's Context we rely on (avoids a direct `hono` dep). */
interface A2uiContext {
  req: {
    header: (name: string) => string | undefined;
    path: string;
    method: string;
    raw: Request;
    bodyCache: Record<string, unknown>;
  };
  res: Response;
}

type Logger = {
  warn: (msg: string, meta?: unknown) => void;
  debug?: (msg: string, meta?: unknown) => void;
};

const isA2aExecution = (c: A2uiContext) =>
  c.req.method === 'POST' && /^\/api\/a2a\/[^/]+\/?$/.test(c.req.path);

const isAgentCard = (c: A2uiContext) =>
  c.req.method === 'GET' &&
  c.req.path.startsWith('/api/.well-known/') &&
  c.req.path.endsWith('/agent-card.json');

const isJson = (res: Response) =>
  (res.headers.get('content-type') ?? '').toLowerCase().includes('application/json');

function replaceResponse(c: A2uiContext, body: unknown, extraHeaders?: Record<string, string>) {
  const headers = new Headers(c.res.headers);
  headers.delete('content-length'); // body length changed after the rewrite
  for (const [k, v] of Object.entries(extraHeaders ?? {})) headers.set(k, v);
  c.res = new Response(JSON.stringify(body), { status: c.res.status, headers });
}

/** Swap the request body Mastra is about to read. Hono serves `c.req.json()` from `bodyCache`. */
function replaceRequestBody(c: A2uiContext, body: unknown) {
  const raw = c.req.raw;
  const headers = new Headers(raw.headers);
  headers.delete('content-length');
  c.req.raw = new Request(raw.url, { method: raw.method, headers, body: JSON.stringify(body) });
  c.req.bodyCache = {};
}

async function readJson(c: A2uiContext): Promise<unknown> {
  try {
    return JSON.parse(await c.req.raw.clone().text());
  } catch {
    return undefined;
  }
}

async function advertiseOnCard(c: A2uiContext, log: Logger) {
  if (c.res.status !== 200 || !isJson(c.res)) return;
  let card: Record<string, unknown>;
  try {
    card = (await c.res.clone().json()) as Record<string, unknown>;
  } catch {
    return;
  }
  const skills = Array.isArray(card.skills) ? (card.skills as Array<{ id?: unknown }>) : [];
  if (!skills.some((s) => s?.id === SHOW_CARD_TOOL)) return;
  // A signed card would fail verification once edited; leave it as signed.
  if (Array.isArray(card.signatures) && card.signatures.length) {
    log.warn('A2UI extension not advertised: the agent card is signed');
    return;
  }
  const caps = (card.capabilities ?? {}) as { extensions?: Array<{ uri?: string }> };
  const extensions = Array.isArray(caps.extensions) ? caps.extensions : [];
  if (extensions.some((e) => e?.uri === A2UI_EXTENSION_URI)) return;
  card.capabilities = { ...caps, extensions: [...extensions, a2uiAgentCardExtension()] };
  replaceResponse(c, card);
}

const TERMINAL_STATES = new Set([
  'completed',
  'failed',
  'canceled',
  'rejected',
  'input-required',
  'auth-required',
]);

type Rpc = { jsonrpc?: unknown; id?: unknown; result?: Record<string, unknown> };
type Part = { kind?: unknown; type?: unknown; text?: unknown; [k: string]: unknown };
type Artifact = { artifactId?: unknown; parts?: Part[]; [k: string]: unknown };

/** Whether a stream frame ends the turn: a final status update, or a Task in a terminal state. */
function endsTurn(payload: Rpc): boolean {
  const r = payload?.result;
  if (!r || typeof r !== 'object') return false;
  const update = (r.statusUpdate ?? r) as { final?: unknown; status?: { state?: unknown } };
  const task = r.task as { status?: { state?: unknown } } | undefined;
  if (update.final === true) return true;
  const state = update.status?.state ?? task?.status?.state;
  return (
    typeof state === 'string' &&
    TERMINAL_STATES.has(
      state
        .toLowerCase()
        .replace(/^task_state_/, '')
        .replaceAll('_', '-'),
    )
  );
}

const isText = (p: Part | undefined): p is Part & { text: string } =>
  !!p &&
  typeof p.text === 'string' &&
  (p.kind === 'text' || p.type === 'text' || (p.kind === undefined && p.type === undefined));

/**
 * The builder's artifact updates, joined per artifact as a client would join them, until the
 * turn ends. Released as one update per artifact in the wire shape the agent used (A2A 0.3
 * `kind: artifact-update` or 1.0 `artifactUpdate`).
 */
class HeldArtifacts {
  private readonly artifacts: Artifact[] = [];
  private envelope: { rpc: Rpc; ids: Record<string, unknown>; v1: boolean } | null = null;

  take(payload: Rpc): boolean {
    const r = payload?.result;
    if (!r || typeof r !== 'object') return false;
    const v1 = !!r.artifactUpdate;
    const update = (v1 ? r.artifactUpdate : r) as {
      artifact?: Artifact;
      append?: unknown;
      taskId?: unknown;
      contextId?: unknown;
    };
    if (!update?.artifact || typeof update.artifact !== 'object') return false;
    this.envelope ??= {
      rpc: { jsonrpc: payload.jsonrpc, id: payload.id },
      ids: { taskId: update.taskId, contextId: update.contextId },
      v1,
    };
    const incoming = update.artifact;
    const at = this.artifacts.findIndex(
      (a) => incoming.artifactId !== undefined && a.artifactId === incoming.artifactId,
    );
    if (at < 0 || update.append !== true) {
      const copy = { ...incoming, parts: [...(incoming.parts ?? [])] };
      if (at < 0) this.artifacts.push(copy);
      else this.artifacts[at] = copy;
      return true;
    }
    const parts = this.artifacts[at]!.parts ?? [];
    for (const part of incoming.parts ?? []) {
      const last = parts[parts.length - 1];
      if (isText(last) && isText(part))
        parts[parts.length - 1] = { ...last, text: last.text + part.text };
      else parts.push(part);
    }
    this.artifacts[at] = { ...this.artifacts[at]!, ...incoming, parts };
    return true;
  }

  /** The held artifacts as frames, emptied. A closing Task that carries artifacts wins. */
  release(closing: Rpc | null): string {
    const artifacts = this.artifacts.splice(0);
    const envelope = this.envelope;
    this.envelope = null;
    if (!envelope || !artifacts.length) return '';
    const task = (closing?.result?.task ?? closing?.result) as { artifacts?: unknown } | undefined;
    if (Array.isArray(task?.artifacts) && task.artifacts.length) return '';
    return artifacts
      .map((artifact) => {
        const update = { ...envelope.ids, artifact, append: false, lastChunk: true };
        const frame: Rpc = {
          ...envelope.rpc,
          result: envelope.v1 ? { artifactUpdate: update } : { kind: 'artifact-update', ...update },
        };
        sanitizeScaffoldReply(frame);
        return `data: ${JSON.stringify(frame)}\n\n`;
      })
      .join('');
  }
}

export function createA2uiMiddleware(log: Logger = console) {
  return async (c: A2uiContext, next: () => Promise<void>): Promise<Response | void> => {
    if (isAgentCard(c)) {
      await next();
      await advertiseOnCard(c, log);
      return;
    }
    if (!isA2aExecution(c)) return next();

    const wire = a2aWireFromHeader(c.req.header('A2A-Version'));
    const body = await readJson(c);
    const metadata = (body as { params?: { message?: { metadata?: unknown } } } | undefined)?.params
      ?.message?.metadata;

    const inbound = prepareInboundMessage(body);
    if (inbound.body !== body) {
      replaceRequestBody(c, inbound.body);
      log.debug?.('A2UI inbound data parts handled', {
        converted: inbound.converted,
        dropped: inbound.dropped,
      });
    }

    // A card left over from an earlier turn cannot exist (the store is per request), but take it
    // anyway so this turn only ever attaches what this turn drew.
    takePendingCard();
    const readCard = pendingCardReader();
    await next();
    if (
      c.res.headers.get('content-type')?.includes('text/event-stream') &&
      c.res.body &&
      (resolveAgentMode() === 'scaffold-builder' || clientAcceptsCatalog(metadata))
    ) {
      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      let pending = '';
      const builder = resolveAgentMode() === 'scaffold-builder';
      const held = new HeldArtifacts();
      const rewrite = (frame: string) => {
        const lines = frame.split(/\r?\n/);
        const data = lines
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        try {
          const payload = JSON.parse(data);
          let before = '';
          if (builder) {
            // Internal markers split across text deltas must not escape, so the builder's
            // text is held and sent once, sanitized, just before the frame that ends the turn.
            // Mastra 1.78 ends a stream with a status update that carries no text: dropping the
            // deltas instead lost the whole answer (Raya card 446).
            if (held.take(payload)) return '';
            if (endsTurn(payload)) before = held.release(payload);
            sanitizeScaffoldReply(payload);
          }
          const state = payload?.result?.status?.state ?? payload?.result?.task?.status?.state;
          if (
            typeof state === 'string' &&
            ['completed', 'input-required', 'auth-required'].includes(
              state
                .toLowerCase()
                .replace(/^task_state_/, '')
                .replaceAll('_', '-'),
            )
          ) {
            const card = readCard();
            if (
              card &&
              clientAcceptsCatalog(metadata) &&
              attachPartToReply(payload, a2uiDataPart(card, wire))
            )
              return `${before}data: ${JSON.stringify(payload)}\n\n`;
          }
          if (builder) return `${before}data: ${JSON.stringify(payload)}\n\n`;
        } catch {
          /* Unrecognized frames pass through unchanged. */
        }
        return frame + '\n\n';
      };
      const transform = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          pending += decoder.decode(chunk, { stream: true });
          if (pending.length > 1_000_000) throw new Error('A2A frame exceeds its limit.');
          let boundary: RegExpExecArray | null;
          while ((boundary = /\r?\n\r?\n/.exec(pending))) {
            controller.enqueue(encoder.encode(rewrite(pending.slice(0, boundary.index))));
            pending = pending.slice(boundary.index + boundary[0].length);
          }
        },
        flush(controller) {
          pending += decoder.decode();
          if (pending) controller.enqueue(encoder.encode(rewrite(pending)));
          // A stream that ended without a closing frame still delivers what the agent wrote.
          const rest = held.release(null);
          if (rest) controller.enqueue(encoder.encode(rest));
        },
      });
      const headers = new Headers(c.res.headers);
      headers.delete('content-length');
      c.res = new Response(c.res.body.pipeThrough(transform), { status: c.res.status, headers });
      return;
    }
    const card = takePendingCard();
    if (!card) return;

    if (!isJson(c.res)) {
      log.warn('A2UI card dropped: cards attach to message/send replies only, not streams');
      return;
    }
    if (!clientAcceptsCatalog(metadata)) return;

    let payload: unknown;
    try {
      payload = await c.res.clone().json();
    } catch {
      return;
    }
    if (!attachPartToReply(payload, a2uiDataPart(card, wire))) return;
    replaceResponse(c, payload, { 'X-A2A-Extensions': A2UI_EXTENSION_URI });
  };
}

export const a2uiMiddleware = createA2uiMiddleware();
