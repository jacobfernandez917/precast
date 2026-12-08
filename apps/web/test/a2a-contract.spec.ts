import fc from 'fast-check';
import { A2A_TASK_STATES, A2aMessageSendRequest, A2aMessageSendResponse } from '@precast/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callAgent } from '../app/lib/a2a-client';

/**
 * WEB-056: the web side of the A2A contract in packages/shared/src/a2a-contract.ts. The request
 * callAgent sends satisfies it, and every reply it allows is one callAgent can read: the text
 * comes back whole, from a task's artifacts or a plain message. AGT-059 holds Mastra's real
 * server to the same schemas.
 */
const KEYS = ['PRECAST_LOCAL_AGENTS', 'ENABLE_AGENTBASE', 'MASTRA_INTERNAL_URL'] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.PRECAST_LOCAL_AGENTS = '1';
  process.env.MASTRA_INTERNAL_URL = 'http://agents.test';
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.unstubAllGlobals();
});

function answer(body: unknown) {
  const sent: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return Response.json(body);
    }),
  );
  return sent;
}

const text = fc.string({ minLength: 1, maxLength: 40 });

describe('A2A contract: the web app', () => {
  it('sends a request the contract accepts, with the thread and the person it is for', async () => {
    const sent = answer({
      jsonrpc: '2.0',
      id: 1,
      result: { kind: 'message', role: 'agent', parts: [{ kind: 'text', text: 'hi' }] },
    });
    await callAgent('example-agent', 'Hello', {
      threadId: 'account-u1::c1',
      resourceId: 'account-u1',
    });
    const request = A2aMessageSendRequest.parse(sent[0]);
    expect(request.method).toBe('message/send');
    expect(request.params.message.contextId).toBe('account-u1::c1');
    expect(request.params.message.metadata?.resourceId).toBe('account-u1');
    expect(request.params.message.parts).toEqual([{ kind: 'text', text: 'Hello' }]);
  });

  it('reads the text of any completed task the contract allows', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(text, { minLength: 1, maxLength: 3 }), { minLength: 1, maxLength: 3 }),
        fc.uuid(),
        async (artifacts, id) => {
          const body = {
            jsonrpc: '2.0',
            id: 1,
            result: {
              kind: 'task',
              id,
              contextId: 'c1',
              status: { state: 'completed' },
              artifacts: artifacts.map((parts) => ({
                parts: parts.map((t) => ({ kind: 'text', text: t })),
              })),
            },
          };
          A2aMessageSendResponse.parse(body);
          answer(body);
          const reply = await callAgent('example-agent', 'Hello');
          expect(reply).toMatchObject({ ok: true, text: artifacts.flat().join('') });
        },
      ),
      { numRuns: 50 },
    );
  });

  it('reads a plain message reply, and reports every task state it allows', async () => {
    await fc.assert(
      fc.asyncProperty(text, async (t) => {
        const body = {
          jsonrpc: '2.0',
          id: 1,
          result: { kind: 'message', role: 'agent', parts: [{ kind: 'text', text: t }] },
        };
        A2aMessageSendResponse.parse(body);
        answer(body);
        expect(await callAgent('example-agent', 'Hello')).toMatchObject({ ok: true, text: t });
      }),
      { numRuns: 30 },
    );
    for (const state of A2A_TASK_STATES) {
      answer({ jsonrpc: '2.0', id: 1, result: { kind: 'task', id: 't', status: { state } } });
      expect((await callAgent('example-agent', 'Hello')).taskState, state).toBe(state);
    }
  });

  it('turns a contract error into a failed reply, never a crash', async () => {
    const body = { jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'internal' } };
    A2aMessageSendResponse.parse(body);
    answer(body);
    expect(await callAgent('example-agent', 'Hello')).toMatchObject({ ok: false, text: null });
  });
});
