import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { Agent } from '@mastra/core/agent';
import { Mastra } from '@mastra/core/mastra';
import { createHonoServer } from '@mastra/deployer/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { a2uiMiddleware } from './middleware/a2ui';
import { handoffMiddleware } from './middleware/handoff';
import { agentAuthMiddleware } from './middleware/auth';
import { handoffTools, HAND_OFF_INSTRUCTIONS } from './tools/hand-off';

/**
 * AGT-054: a Raya handoff through Mastra's own A2A server, not a stand-in. The scripted model asks
 * for `hand_off` on the first call and answers in text on the second; tool validation, execution,
 * the A2A handler and the task format are the real Mastra code path, so an upgrade that moves the
 * reply breaks this test.
 */

const HANDOFF_ARGS = { to: '@Reviewer', request: 'Review the login fix in PR 42.' };

/** What the model was sent on each call, newest last. */
const modelCalls: Array<{ stream?: boolean; messages: Array<{ role: string; content: unknown }> }> =
  [];

type Turn = { content?: string; toolCall?: { name: string; arguments: string } };

/** One scripted model turn, in whichever form the caller asked for. */
function reply(turn: Turn, stream: boolean | undefined): Response {
  const tool_calls = turn.toolCall
    ? [{ index: 0, id: 'call_1', type: 'function', function: turn.toolCall }]
    : undefined;
  const finish = turn.toolCall ? 'tool_calls' : 'stop';
  if (!stream) {
    return Response.json({
      id: 'c1',
      object: 'chat.completion',
      created: 0,
      model: 'scripted',
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: turn.content ?? null, tool_calls },
          finish_reason: finish,
        },
      ],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
  }
  return sse([chunk({ role: 'assistant', content: turn.content, tool_calls }), chunk({}, finish)]);
}

function sse(chunks: unknown[]): Response {
  const body = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

const chunk = (delta: unknown, finish: string | null = null) => ({
  id: 'c1',
  object: 'chat.completion.chunk',
  created: 0,
  model: 'scripted',
  choices: [{ index: 0, delta, finish_reason: finish }],
  ...(finish ? { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } } : {}),
});

const scripted = createOpenAICompatible({
  name: 'scripted',
  baseURL: 'https://scripted.invalid/v1',
  apiKey: 'unused',
  fetch: async (_url, init) => {
    const req = JSON.parse(String(init?.body)) as (typeof modelCalls)[number];
    modelCalls.push(req);
    const lastUser = [...req.messages].reverse().find((m) => m.role === 'user');
    const wantsHandoff = JSON.stringify(lastUser?.content ?? '').includes('#handoff');
    const toolDone = req.messages.some((m) => m.role === 'tool');
    if (wantsHandoff && !toolDone) {
      return reply(
        { toolCall: { name: 'hand_off', arguments: JSON.stringify(HANDOFF_ARGS) } },
        req.stream,
      );
    }
    return reply({ content: 'Done.' }, req.stream);
  },
})('scripted');

let app: Awaited<ReturnType<typeof createHonoServer>>;

beforeAll(async () => {
  const agent = new Agent({
    id: 'handoff-agent',
    name: 'Handoff Agent',
    instructions: `Test agent.\n\n${HAND_OFF_INSTRUCTIONS}`,
    model: scripted,
    tools: { ...handoffTools },
  });
  const mastra = new Mastra({
    agents: { 'handoff-agent': agent },
    server: { middleware: [agentAuthMiddleware, a2uiMiddleware, handoffMiddleware] },
  });
  app = await createHonoServer(mastra, { tools: {} });
});

const send = (text: string, headers: Record<string, string> = {}) =>
  app.request('/api/a2a/handoff-agent', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'message/send',
      params: {
        message: {
          kind: 'message',
          role: 'user',
          messageId: crypto.randomUUID(),
          parts: [{ kind: 'text', text }],
        },
      },
    }),
  });

type Reply = {
  error?: { message: string };
  result: {
    artifacts?: Array<{ parts: Array<Record<string, unknown>> }>;
    task?: { artifacts: Array<{ parts: Array<Record<string, unknown>> }> };
  };
};
const partsOf = (r: Reply) => (r.result.task ?? r.result).artifacts!.at(-1)!.parts;

describe('AGT-054 Raya handoff through the real Mastra A2A server', () => {
  it('attaches the handoff the model made to the reply, beside its text, as Raya reads it', async () => {
    const reply = (await (await send('#handoff the login fix needs review')).json()) as Reply;
    expect(reply.error).toBeUndefined();
    const parts = partsOf(reply);
    expect(parts.find((p) => p.kind === 'text')).toMatchObject({ text: 'Done.' });
    expect(parts.filter((p) => p.kind === 'data')).toEqual([
      {
        kind: 'data',
        data: {
          rayaHandoff: {
            v: 1,
            handoffs: [{ to: 'reviewer', request: 'Review the login fix in PR 42.' }],
          },
        },
      },
    ]);
    const toolResult = modelCalls.at(-1)!.messages.find((m) => m.role === 'tool');
    expect(JSON.stringify(toolResult)).toContain('handedOff');
  });

  it('does the same on the A2A 1.0 wire', async () => {
    const reply = (await (await send('#handoff review', { 'A2A-Version': '1.0' })).json()) as Reply;
    expect(reply.error).toBeUndefined();
    expect(partsOf(reply).at(-1)).toMatchObject({
      mediaType: 'application/json',
      data: { rayaHandoff: { v: 1 } },
    });
  });

  it('a turn with no handoff gets a reply with no handoff part', async () => {
    const reply = (await (await send('hello')).json()) as Reply;
    expect(partsOf(reply).some((p) => 'data' in p)).toBe(false);
  });
});
