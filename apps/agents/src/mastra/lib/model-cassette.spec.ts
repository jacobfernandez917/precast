import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { Agent } from '@mastra/core/agent';
import { describe, expect, it } from 'vitest';
import { CassetteMissError, withCassette } from './model-cassette';

/**
 * AGT-060: a recorded model answer replays without the model. Recording calls the model once and
 * saves what it returned (no token, no headers); replaying answers the same prompt identically,
 * for both generate and stream, and a prompt with no recording fails with a clear error.
 */
let calls = 0;
const model = (fail = false) =>
  createOpenAICompatible({
    name: 'scripted',
    baseURL: 'https://scripted.invalid/v1',
    apiKey: 'secret-key-never-recorded',
    fetch: async (_url, init) => {
      if (fail) throw new Error('replay must not call the model');
      calls++;
      const { stream, messages } = JSON.parse(String(init?.body)) as {
        stream?: boolean;
        messages: Array<{ content: unknown }>;
      };
      const content = `Answer ${calls} to ${JSON.stringify(messages.at(-1)?.content)}`;
      const base = { id: 'c1', created: 0, model: 'scripted' };
      const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
      if (!stream) {
        return Response.json({
          ...base,
          object: 'chat.completion',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage,
        });
      }
      const chunk = (delta: unknown, finish: string | null) =>
        `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }], ...(finish ? { usage } : {}) })}\n\n`;
      return new Response(
        chunk({ role: 'assistant', content }, null) + chunk({}, 'stop') + 'data: [DONE]\n\n',
        { headers: { 'content-type': 'text/event-stream', authorization: 'Bearer leaked' } },
      );
    },
  })('scripted');

const agent = (m: ReturnType<typeof withCassette>) =>
  new Agent({ id: 'cassette-agent', name: 'Cassette', instructions: 'Test.', model: m });

describe('model cassette', () => {
  it('records once, then replays generate and stream without the model', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cassette-')), 'example.json');
    const recorder = agent(withCassette(model(), { file, mode: 'record' }));
    const generated = (await recorder.generate('Hello')).text;
    const streamed = await (await recorder.stream('Stream please')).text;
    expect(calls).toBe(2);

    const player = agent(withCassette(model(true), { file, mode: 'replay' }));
    expect((await player.generate('Hello')).text).toBe(generated);
    expect(await (await player.stream('Stream please')).text).toBe(streamed);
    expect(calls).toBe(2);

    const saved = readFileSync(file, 'utf8');
    expect(saved).not.toMatch(/secret-key|Bearer|authorization/i);
  });

  it('fails clearly on a prompt it has no recording for', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'cassette-')), 'empty.json');
    const player = agent(withCassette(model(true), { file, mode: 'replay' }));
    await expect(player.generate('Never recorded')).rejects.toThrow(CassetteMissError);
  });
});
