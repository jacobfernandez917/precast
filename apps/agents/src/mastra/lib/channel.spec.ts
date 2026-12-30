import { PROJECT_NAME } from '@precast/shared';
import { Agent } from '@mastra/core/agent';
import { describe, expect, it } from 'vitest';
import { createAuthMiddleware } from '../middleware/auth';
import {
  CHANNEL_METADATA_KEY,
  channelFromMetadata,
  channelGuidance,
  withChannelGuidance,
} from './channel';
import { currentChannel, runWithRequestContext } from './request-context';

/**
 * AGT-063 (T-504): an agent made from Precast knows when it is answering in Slack, and whether in
 * a direct message or a channel thread, from the metadata AgentBase sends, and writes for it.
 */
describe('AGT-063 · agents know when they answer in Slack', () => {
  it('reads the channel from A2A message metadata and ignores anything else', () => {
    expect(
      channelFromMetadata({ [CHANNEL_METADATA_KEY]: { provider: 'slack', conversation: 'dm' } }),
    ).toEqual({ provider: 'slack', conversation: 'dm' });
    for (const other of [
      undefined,
      null,
      'slack',
      {},
      { [CHANNEL_METADATA_KEY]: { provider: 'teams', conversation: 'dm' } },
      { [CHANNEL_METADATA_KEY]: { provider: 'slack', conversation: 'group' } },
    ])
      expect(channelFromMetadata(other)).toBeUndefined();
  });

  it('tells the agent to write for Slack, and says more in a channel others can read', () => {
    const dm = channelGuidance({ provider: 'slack', conversation: 'dm' });
    const channel = channelGuidance({ provider: 'slack', conversation: 'channel' });
    for (const text of [dm, channel]) {
      expect(text).toContain('Slack formatting');
      expect(text).toContain('one question at a time');
      expect(text).toMatch(/Cards, forms and buttons do not show/);
    }
    expect(dm).toContain('direct message');
    expect(channel).toContain('Other people in the channel can see this thread');
    expect(dm).not.toContain('Other people');
    expect(channelGuidance(undefined)).toBe('');
  });

  it('adds the guidance only on a Slack turn, so the web is unchanged', () => {
    const instructions = withChannelGuidance('Base rules.');
    expect(instructions()).toBe('Base rules.');
    const inSlack = runWithRequestContext(
      { channel: { provider: 'slack', conversation: 'channel' } },
      instructions,
    );
    expect(inSlack.startsWith('Base rules.\n\nThis conversation is in Slack')).toBe(true);
  });

  it('a Mastra agent resolves its instructions inside the turn, so it sees the channel', async () => {
    const agent = new Agent({
      id: 'channel-probe',
      name: 'Channel probe',
      instructions: withChannelGuidance('Base rules.'),
      model: 'openai/gpt-4o-mini',
    });
    expect(await agent.getInstructions()).toBe('Base rules.');
    const inDm = await runWithRequestContext(
      { channel: { provider: 'slack', conversation: 'dm' } },
      () => agent.getInstructions(),
    );
    expect(String(inDm)).toContain('This conversation is in Slack: a direct message');
  });

  it('the auth middleware carries the channel through the turn, on every agent', async () => {
    const seen: unknown[] = [];
    for (const metadata of [
      { [CHANNEL_METADATA_KEY]: { provider: 'slack', conversation: 'dm' } },
      { [CHANNEL_METADATA_KEY]: { provider: 'slack', conversation: 'everyone' } },
      undefined,
    ]) {
      const raw = new Request('https://agent.test/api/a2a/example-agent', {
        method: 'POST',
        body: JSON.stringify({
          params: { message: { metadata, parts: [{ kind: 'text', text: 'hi' }] } },
        }),
      });
      await createAuthMiddleware()(
        {
          req: { path: '/api/a2a/example-agent', raw, header: () => undefined },
          json: (body: Record<string, unknown>, status: number) =>
            new Response(JSON.stringify(body), { status }),
          res: new Response(),
        } as never,
        async () => {
          seen.push(currentChannel());
        },
      );
    }
    expect(seen).toEqual([{ provider: 'slack', conversation: 'dm' }, undefined, undefined]);
  });
});

/**
 * AGT-064 (T-509/T-571): Slack has no attached PRD. The builder can prepare a Slack build
 * and request approval. Direct Computer execution stays inside a signed-in Raya scope.
 */
describe('AGT-064 · the Scaffold Builder in Slack', () => {
  it('has no pending PRD outside Raya, so setup steps never fail on one', async () => {
    const { pendingPrdDraft } = await import('./prd-drafts');
    const inSlack = { channel: { provider: 'slack', conversation: 'dm' } } as const;
    await expect(runWithRequestContext(inSlack, () => pendingPrdDraft())).resolves.toBeUndefined();
    await expect(runWithRequestContext({}, () => pendingPrdDraft())).resolves.toBeUndefined();
    const { inRayaConversation } = await import('./request-context');
    expect(runWithRequestContext(inSlack, inRayaConversation)).toBe(false);
    expect(
      runWithRequestContext(
        { rayaUserDelegation: 'x.y.z', agentbaseChain: 'chain' },
        inRayaConversation,
      ),
    ).toBe(true);
  });

  it('refuses to read a PRD in Slack and says why', async () => {
    const previous = {
      mode: process.env.PRECAST_AGENT_MODE,
      prd: process.env.PRECAST_PRD_BUILD_ENABLED,
    };
    process.env.PRECAST_AGENT_MODE = 'scaffold-builder';
    process.env.PRECAST_PRD_BUILD_ENABLED = '1';
    try {
      const { readPrd } = await import('../tools/read-prd');
      await expect(
        runWithRequestContext({ channel: { provider: 'slack', conversation: 'dm' } }, () =>
          readPrd({}),
        ),
      ).rejects.toThrow(/only in a 917 Versa conversation.*Slack does not pass attachments/);
    } finally {
      if (previous.mode === undefined) delete process.env.PRECAST_AGENT_MODE;
      else process.env.PRECAST_AGENT_MODE = previous.mode;
      if (previous.prd === undefined) delete process.env.PRECAST_PRD_BUILD_ENABLED;
      else process.env.PRECAST_PRD_BUILD_ENABLED = previous.prd;
    }
  });

  it('asks for approval instead of running Computer tools directly on Slack turns', async () => {
    const { SCAFFOLD_IN_SLACK } = await import('../agents/scaffold-builder');
    const instructions = withChannelGuidance('Base rules.', SCAFFOLD_IN_SLACK);
    expect(instructions()).toBe('Base rules.');
    const inSlack = runWithRequestContext(
      { channel: { provider: 'slack', conversation: 'dm' } },
      instructions,
    );
    expect(inSlack).toContain('set requestSlackApproval');
    expect(inSlack).toContain('Only mention that limit if the user refers to an attachment');
    const bypass = `Do not call scaffold-${PROJECT_NAME}-project or read-${PROJECT_NAME}-prd in Slack`;
    expect(inSlack).toContain(bypass);
    expect(inSlack.indexOf('This conversation is in Slack')).toBeLessThan(
      inSlack.indexOf('set requestSlackApproval'),
    );
  });
});
