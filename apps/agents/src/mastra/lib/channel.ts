import { z } from 'zod';
import { currentChannel } from './request-context';

/**
 * T-504 — where the person is talking to the agent.
 *
 * When someone mentions an AgentBase agent in Slack, sends it a direct message, or replies in its
 * thread, AgentBase runs the agent over A2A with this in the message metadata:
 *
 *   "agentbase/channel": { "provider": "slack", "conversation": "dm" | "channel" }
 *
 * Every agent in this project reads it through `withChannelGuidance`, so an agent made from
 * Precast writes for Slack with no extra work: Slack's own formatting, short replies, one question
 * at a time, and no cards (Slack cannot show them). Each Slack thread or DM thread already has its
 * own A2A `contextId`, so memory follows the conversation as it does on the web.
 *
 * A formatting hint, never authority. It comes from the request body, so nothing here may decide
 * who the person is, what they may do, or which tools run; identity stays with the headers
 * AgentBase sets (see request-context.ts). A malformed or unknown value is ignored.
 */
export const CHANNEL_METADATA_KEY = 'agentbase/channel';

const channelSchema = z.object({
  provider: z.literal('slack'),
  conversation: z.enum(['dm', 'channel']),
});

export type ChannelSurface = z.infer<typeof channelSchema>;

/** The channel named in an A2A message's metadata, or `undefined` for the web and anything else. */
export function channelFromMetadata(metadata: unknown): ChannelSurface | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const parsed = channelSchema.safeParse(
    (metadata as Record<string, unknown>)[CHANNEL_METADATA_KEY],
  );
  return parsed.success ? parsed.data : undefined;
}

/** What an agent is told for a turn in Slack; empty everywhere else. */
export function channelGuidance(channel: ChannelSurface | undefined = currentChannel()): string {
  if (channel?.provider !== 'slack') return '';
  const where =
    channel.conversation === 'dm'
      ? 'a direct message with one person. Each of their messages starts a thread, and replies in it continue this conversation.'
      : 'a thread in a Slack channel that other people can read. Replies in the thread continue this conversation.';
  return [
    `This conversation is in Slack: ${where}`,
    'Write for Slack, not a web page:',
    '- Use Slack formatting: *bold*, _italic_, `code`, ```code blocks```, "- " for bullets, and <https://example.com|link text> for links. No Markdown headings, tables or images; Slack shows them as raw symbols.',
    '- Keep each reply short enough to read without scrolling, and lead with the answer.',
    '- Ask one question at a time, in plain words, and wait for the reply. Cards, forms and buttons do not show in Slack, so never rely on one.',
    channel.conversation === 'channel'
      ? '- Other people in the channel can see this thread. Never repeat private details the person shared elsewhere.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * An agent's instructions with the channel guidance appended on turns that come from Slack.
 * Pass the result as Mastra's `instructions`; it is read per turn, inside the request context.
 * `inSlack` adds what this agent in particular cannot do there (T-509).
 */
export function withChannelGuidance(instructions: string, inSlack?: string): () => string {
  return () => {
    const guidance = channelGuidance();
    if (!guidance) return instructions;
    return [instructions, guidance, inSlack].filter(Boolean).join('\n\n');
  };
}
