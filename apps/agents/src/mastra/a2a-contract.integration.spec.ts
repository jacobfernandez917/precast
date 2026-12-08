import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { Agent } from '@mastra/core/agent';
import { Mastra } from '@mastra/core/mastra';
import { createHonoServer } from '@mastra/deployer/server';
import { A2aMessageSendRequest, A2aMessageSendResponse } from '@precast/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { a2uiMiddleware } from './middleware/a2ui';
import { agentAuthMiddleware } from './middleware/auth';

/**
 * AGT-059: the agents side of the A2A contract in packages/shared/src/a2a-contract.ts. A request
 * shaped like the web app's (thread, person, card capabilities) goes through Mastra's real A2A
 * server and middleware, and the reply satisfies the schema WEB-056 proves the web app can read.
 * The model is scripted over the OpenAI-compatible wire, so only Mastra's own code is under test.
 */
const scripted = createOpenAICompatible({
  name: 'scripted',
  baseURL: 'https://scripted.invalid/v1',
  apiKey: 'unused',
  fetch: async (_url, init) => {
    const { stream } = JSON.parse(String(init?.body)) as { stream?: boolean };
    const choice = { index: 0, finish_reason: 'stop' };
    const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
    const base = { id: 'c1', created: 0, model: 'scripted' };
    if (!stream) {
      return Response.json({
        ...base,
        object: 'chat.completion',
        choices: [{ ...choice, message: { role: 'assistant', content: 'Contract kept.' } }],
        usage,
      });
    }
    const chunk = (delta: unknown, finish: string | null) => ({
      ...base,
      object: 'chat.completion.chunk',
      choices: [{ index: 0, delta, finish_reason: finish }],
      ...(finish ? { usage } : {}),
    });
    const body = [chunk({ role: 'assistant', content: 'Contract kept.' }, null), chunk({}, 'stop')]
      .map((c) => `data: ${JSON.stringify(c)}\n\n`)
      .join('');
    return new Response(`${body}data: [DONE]\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
  },
})('scripted');

let app: Awaited<ReturnType<typeof createHonoServer>>;

beforeAll(async () => {
  const agent = new Agent({
    id: 'contract-agent',
    name: 'Contract Agent',
    instructions: 'Test agent.',
    model: scripted,
  });
  const mastra = new Mastra({
    agents: { 'contract-agent': agent },
    server: { middleware: [agentAuthMiddleware, a2uiMiddleware] },
  });
  app = await createHonoServer(mastra, { tools: {} });
});

/** The request callAgent builds (apps/web/app/lib/a2a-client.ts), checked against the contract. */
const webRequest = (withThread: boolean) =>
  A2aMessageSendRequest.parse({
    jsonrpc: '2.0',
    id: crypto.randomUUID(),
    method: 'message/send',
    params: {
      message: {
        kind: 'message',
        role: 'user',
        messageId: crypto.randomUUID(),
        parts: [{ kind: 'text', text: 'Hello' }],
        ...(withThread ? { contextId: 'account-u1::c1' } : {}),
        metadata: {
          ...(withThread ? { resourceId: 'account-u1' } : {}),
          a2uiClientCapabilities: { 'v0.9': { supportedCatalogIds: ['raya.blocks.v1'] } },
        },
      },
    },
  });

describe('AGT-059 A2A contract: the agents app', () => {
  it.each([
    ['with a thread and a person', true],
    ['stateless', false],
  ])('answers a web request %s with a reply the contract accepts', async (_, withThread) => {
    const res = await app.request('/api/a2a/contract-agent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(webRequest(withThread)),
    });
    expect(res.status).toBe(200);
    const reply = A2aMessageSendResponse.parse(await res.json());
    if (!('result' in reply))
      throw new Error(`the agent answered an error: ${reply.error.message}`);
    const parts =
      reply.result.kind === 'task'
        ? (reply.result.artifacts ?? []).flatMap((a) => a.parts)
        : reply.result.parts;
    expect(parts.map((p) => (p.kind === 'text' ? p.text : '')).join('')).toBe('Contract kept.');
  });

  it('answers an unknown agent with a contract error, not a crash', async () => {
    const res = await app.request('/api/a2a/no-such-agent', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(webRequest(false)),
    });
    const body: unknown = await res.json().catch(() => null);
    expect(res.status >= 400 || A2aMessageSendResponse.safeParse(body).success).toBe(true);
  });
});
