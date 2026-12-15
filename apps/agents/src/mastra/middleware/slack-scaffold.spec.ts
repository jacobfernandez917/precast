import { PROJECT_NAME } from '@precast/shared';
import { noopObserve } from '@mastra/core/tools';
import { describe, expect, it, vi } from 'vitest';
import { runWithRequestContext } from '../lib/request-context';
import { prepareScaffoldTool } from '../tools/prepare-scaffold';
import type { scaffoldProject } from '../tools/scaffold-project';
import { createSlackScaffoldMiddleware } from './slack-scaffold';

const choices = { projectName: 'slack-demo', theme: 'nova', services: 'deferred', preview: 'off' };
const proof = { agentbaseChain: 'fixture-chain', rayaUserDelegation: 'fixture-delegation' };
function request(text: string) {
  const path = '/api/a2a/scaffold-builder';
  return {
    req: {
      path,
      method: 'POST',
      raw: new Request('https://fixture.test' + path, {
        method: 'POST',
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'message/send',
          params: {
            message: {
              contextId: 'room',
              parts: [{ kind: 'text', text }],
            },
          },
        }),
      }),
    },
    res: new Response(),
  };
}

describe('Slack scaffold continuation', () => {
  const invocation = { observe: noopObserve };
  const preferences = {
    projectName: choices.projectName,
    theme: 'nova' as const,
    model: 'later' as const,
    database: 'later' as const,
    useDefaults: false,
  };

  it('returns the preparation tool choices as a data part without asking the model to copy them', async () => {
    const ctx = request('Please build this');
    await runWithRequestContext({ channel: { provider: 'slack', conversation: 'dm' } }, () =>
      createSlackScaffoldMiddleware()(ctx, async () => {
        const prepared = await prepareScaffoldTool.execute!(
          { ...preferences, requestSlackApproval: true },
          invocation,
        );
        expect(prepared).toMatchObject({ state: 'ready', execution: choices });
        ctx.res = Response.json({
          jsonrpc: '2.0',
          result: {
            kind: 'message',
            parts: [{ kind: 'text', text: 'Ready for approval.' }],
          },
        });
      }),
    );
    expect((await ctx.res.json()).result.parts[1]).toEqual({
      kind: 'data',
      data: { agentbase: { slackScaffold: choices } },
    });
  });
  it.each([
    { ...preferences, requestSlackApproval: false },
    { ...preferences, database: undefined, requestSlackApproval: true },
  ])('only emits a request for an explicit build with complete choices', async (input) => {
    const ctx = request('Scaffold setup');
    const reply = { result: { kind: 'message', parts: [{ kind: 'text', text: 'Setup.' }] } };
    await runWithRequestContext({ channel: { provider: 'slack', conversation: 'dm' } }, () =>
      createSlackScaffoldMiddleware()(ctx, async () => {
        await prepareScaffoldTool.execute!(input, invocation);
        ctx.res = Response.json(reply);
      }),
    );
    expect(await ctx.res.json()).toEqual(reply);
  });

  it('passes the exact approved choices to the existing build without a model turn', async () => {
    const build = vi.fn(async () => ({ state: 'succeeded' })) as unknown as typeof scaffoldProject;
    const ctx = request('precast-slack-approved:v1:' + JSON.stringify(choices));
    const next = vi.fn(async () => {});
    await runWithRequestContext(proof, () => createSlackScaffoldMiddleware(build)(ctx, next));
    expect(build).toHaveBeenCalledOnce();
    expect(build).toHaveBeenCalledWith(choices);
    expect(next).not.toHaveBeenCalled();
    const body = await ctx.res.json();
    const succeeded = `${PROJECT_NAME}-slack-result:v1:{"state":"succeeded"}`;
    expect(body.result.parts[0].text).toBe(succeeded);
  });

  it('rejects continuation without delegation and cannot run malformed or Slack-inaccessible PRD input', async () => {
    const build = vi.fn() as unknown as typeof scaffoldProject;
    const next = vi.fn(async () => {});
    const handler = createSlackScaffoldMiddleware(build);
    await runWithRequestContext({ agentbaseChain: 'fixture-chain' }, () =>
      handler(request('precast-slack-approved:v1:' + JSON.stringify(choices)), next),
    );
    expect(next).toHaveBeenCalledOnce();
    for (const serialized of [
      '{',
      JSON.stringify({ ...choices, prdId: 'deafdeaf-4444-4444-8444-444444444444' }),
    ]) {
      const ctx = request('precast-slack-approved:v1:' + serialized);
      await runWithRequestContext(proof, () => handler(ctx, next));
      expect((await ctx.res.json()).result.parts[0].text).toBe(
        'precast-slack-result:v1:{"state":"failed"}',
      );
    }
    expect(build).not.toHaveBeenCalled();
  });
});
