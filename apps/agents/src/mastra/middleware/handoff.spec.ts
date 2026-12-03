import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { createAuthMiddleware } from './auth';
import { createHandoffMiddleware } from './handoff';
import { handOff } from '../tools/hand-off';
import { runWithRequestContext } from '../lib/request-context';
import { MAX_HANDOFFS, attachHandoffPart, rayaHandoffPart } from '../lib/raya-handoff';

/**
 * AGT-053: Raya typed handoffs. `hand_off` holds each handoff for the turn; the middleware
 * attaches one `rayaHandoff` part to the `message/send` reply, in the shape Raya reads
 * (`kind: 'data'`, `data.rayaHandoff.v === 1`, in the task's last artifact).
 */

describe('hand_off tool', () => {
  it('needs a conversation turn', () => {
    expect(handOff({ to: 'reviewer', request: 'Review PR 42.' })).toMatchObject({
      handedOff: false,
    });
  });

  it('keys by handle without @ and lowercased, keeps the first request, and stops at the cap', () => {
    runWithRequestContext({}, () => {
      expect(handOff({ to: '@Reviewer', request: 'Review PR 42.' })).toEqual({
        handedOff: true,
        to: 'reviewer',
      });
      const again = handOff({ to: 'reviewer', request: 'Something else.' });
      expect(again).toMatchObject({ handedOff: false });
      if (!again.handedOff) expect(again.reason).toContain('@reviewer');
      for (let i = 1; i < MAX_HANDOFFS; i++) handOff({ to: `agent${i}`, request: 'Help.' });
      expect(handOff({ to: 'one-too-many', request: 'Help.' })).toMatchObject({
        handedOff: false,
      });
    });
  });
});

describe('attachHandoffPart', () => {
  const part = rayaHandoffPart([{ to: 'qa', request: 'Test it.' }], '0.3');

  it('puts the part in a task’s last artifact', () => {
    const payload = {
      result: {
        kind: 'task',
        artifacts: [{ parts: [] }, { parts: [{ kind: 'text', text: 'Done.' }] }],
      },
    };
    expect(attachHandoffPart(payload, part)).toBe(true);
    expect(payload.result.artifacts[1]!.parts.at(-1)).toEqual({
      kind: 'data',
      data: { rayaHandoff: { v: 1, handoffs: [{ to: 'qa', request: 'Test it.' }] } },
    });
  });

  it('puts it in a bare message’s parts', () => {
    const payload = { result: { kind: 'message', parts: [{ kind: 'text', text: 'Done.' }] } };
    expect(attachHandoffPart(payload, part)).toBe(true);
    expect(payload.result.parts).toHaveLength(2);
  });

  it('leaves an error, and a reply Raya would not read the part from, unchanged', () => {
    expect(attachHandoffPart({ error: { code: 1 } }, part)).toBe(false);
    const statusOnly = { result: { kind: 'task', status: { message: { parts: [] } } } };
    expect(attachHandoffPart(statusOnly, part)).toBe(false);
    expect(statusOnly.result.status.message.parts).toHaveLength(0);
  });

  it('uses the A2A 1.0 part shape on that wire', () => {
    expect(rayaHandoffPart([], '1.0')).toMatchObject({ mediaType: 'application/json' });
    expect(rayaHandoffPart([], '1.0')).not.toHaveProperty('kind');
  });
});

function app(opts: { stream?: boolean } = {}) {
  const log = { warn: vi.fn() };
  const h = new Hono();
  h.use('*', createAuthMiddleware() as never);
  h.use('*', createHandoffMiddleware(log) as never);
  h.post('/api/a2a/:agentId', async (c) => {
    const rpc = (await c.req.json()) as {
      id: number;
      params: { message: { parts: Array<{ text?: string }> } };
    };
    const text = rpc.params.message.parts.map((p) => p.text ?? '').join(' ');
    const to = /#to:(\S+)/.exec(text)?.[1];
    if (to) {
      await new Promise((r) => setTimeout(r, text.includes('#slow') ? 25 : 5));
      handOff({ to, request: `Please help ${to}.` });
    }
    if (opts.stream)
      return new Response('data: {"jsonrpc":"2.0"}\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      });
    return c.json({
      jsonrpc: '2.0',
      id: rpc.id,
      result: {
        kind: 'task',
        id: 't1',
        status: { state: 'completed' },
        artifacts: [{ artifactId: 'a', parts: [{ kind: 'text', text: 'Done.' }] }],
      },
    });
  });
  return { h, log };
}

const send = (h: Hono, text: string) =>
  h.request('/api/a2a/agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'message/send',
      params: {
        message: { kind: 'message', role: 'user', messageId: 'm', parts: [{ kind: 'text', text }] },
      },
    }),
  });

type Reply = { result: { artifacts: Array<{ parts: Array<Record<string, unknown>> }> } };
const handoffsIn = (r: Reply) =>
  r.result.artifacts
    .at(-1)!
    .parts.filter((p) => p.kind === 'data')
    .map((p) => (p.data as { rayaHandoff: { handoffs: unknown[] } }).rayaHandoff.handoffs);

describe('handoff middleware', () => {
  it('attaches this turn’s handoffs beside the text', async () => {
    const { h } = app();
    const reply = (await (await send(h, '#to:qa')).json()) as Reply;
    expect(reply.result.artifacts[0]!.parts[0]).toMatchObject({ kind: 'text', text: 'Done.' });
    expect(handoffsIn(reply)).toEqual([[{ to: 'qa', request: 'Please help qa.' }]]);
  });

  it('adds nothing to a turn that handed off to no one', async () => {
    const { h } = app();
    expect(handoffsIn((await (await send(h, 'hello')).json()) as Reply)).toEqual([]);
  });

  it('keeps concurrent turns apart', async () => {
    const { h } = app();
    const [a, b] = await Promise.all([send(h, '#to:qa #slow'), send(h, '#to:reviewer')]);
    expect(handoffsIn((await a.json()) as Reply)).toEqual([
      [{ to: 'qa', request: 'Please help qa.' }],
    ]);
    expect(handoffsIn((await b.json()) as Reply)).toEqual([
      [{ to: 'reviewer', request: 'Please help reviewer.' }],
    ]);
  });

  it('drops handoffs from a streamed turn with a warning, leaving the stream alone', async () => {
    const { h, log } = app({ stream: true });
    const res = await send(h, '#to:qa');
    expect(await res.text()).toBe('data: {"jsonrpc":"2.0"}\n\n');
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('not streams'), { count: 1 });
  });
});
