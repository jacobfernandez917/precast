import { a2aWireFromHeader } from '@precast/a2ui';
import { takePendingHandoffs } from '../lib/request-context';
import { attachHandoffPart, rayaHandoffPart } from '../lib/raya-handoff';

/**
 * Attaches the handoffs `hand_off` made during a turn to that turn's `message/send` reply, as one
 * `rayaHandoff` data part (see lib/raya-handoff.ts). Raya calls agents with `message/send`;
 * handoffs made during a streamed turn are dropped with a warning.
 *
 * Must run INSIDE the auth middleware: it reads the per-request store that one opens.
 */

/** Minimal slice of Hono's Context we rely on (avoids a direct `hono` dep). */
interface HandoffContext {
  req: { header: (name: string) => string | undefined; path: string; method: string };
  res: Response;
}

type Logger = { warn: (msg: string, meta?: unknown) => void };

const isA2aExecution = (c: HandoffContext) =>
  c.req.method === 'POST' && /^\/api\/a2a\/[^/]+\/?$/.test(c.req.path);

export function createHandoffMiddleware(log: Logger = console) {
  return async (c: HandoffContext, next: () => Promise<void>): Promise<void> => {
    if (!isA2aExecution(c)) return next();
    // The store is per request, so nothing can be left from another turn; take anyway so this
    // turn only ever attaches what this turn handed off.
    takePendingHandoffs();
    await next();
    const handoffs = takePendingHandoffs();
    if (!handoffs.length) return;

    if (!(c.res.headers.get('content-type') ?? '').toLowerCase().includes('application/json')) {
      log.warn('Raya handoffs dropped: they attach to message/send replies only, not streams', {
        count: handoffs.length,
      });
      return;
    }
    let payload: unknown;
    try {
      payload = await c.res.clone().json();
    } catch {
      return;
    }
    const part = rayaHandoffPart(handoffs, a2aWireFromHeader(c.req.header('A2A-Version')));
    if (!attachHandoffPart(payload, part)) {
      log.warn('Raya handoffs dropped: the reply has no text part to sit beside', {
        count: handoffs.length,
      });
      return;
    }
    const headers = new Headers(c.res.headers);
    headers.delete('content-length');
    c.res = new Response(JSON.stringify(payload), { status: c.res.status, headers });
  };
}

export const handoffMiddleware = createHandoffMiddleware();
