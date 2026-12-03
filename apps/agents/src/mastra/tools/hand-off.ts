import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { addPendingHandoff } from '../lib/request-context';
import {
  HAND_OFF_INSTRUCTIONS,
  HAND_OFF_TOOL,
  MAX_HANDOFFS,
  handOffInput,
  handoffHandle,
  type RayaHandoff,
} from '../lib/raya-handoff';

export { HAND_OFF_INSTRUCTIONS };

export type HandOffResult = { handedOff: true; to: string } | { handedOff: false; reason: string };

/**
 * Hold one handoff for this turn's reply. The handoff middleware attaches it to the A2A response;
 * nothing here touches the reply itself. A plain function so it tests without the Mastra runtime.
 */
export function handOff(input: RayaHandoff): HandOffResult {
  const to = handoffHandle(input.to);
  switch (addPendingHandoff({ to, request: input.request.trim() }, MAX_HANDOFFS)) {
    case 'added':
      return { handedOff: true, to };
    case 'duplicate':
      return { handedOff: false, reason: `You already handed off to @${to} in this reply.` };
    case 'full':
      return {
        handedOff: false,
        reason: `A reply can hand off to at most ${MAX_HANDOFFS} agents. Answer the rest yourself.`,
      };
    case 'no_turn':
      return { handedOff: false, reason: 'Handoffs only go with a reply in a conversation.' };
  }
}

export const handOffTool = createTool({
  id: HAND_OFF_TOOL,
  description:
    'Ask another agent in this Raya team to act, when the conversation says to hand off with a ' +
    'rayaHandoff data part. One call per agent. Always write your reply as text too.',
  inputSchema: handOffInput,
  outputSchema: z.union([
    z.object({ handedOff: z.literal(true), to: z.string() }),
    z.object({ handedOff: z.literal(false), reason: z.string() }),
  ]),
  execute: async (input) => handOff(input),
});

/**
 * Spread into an agent's `tools` to let it hand off in Raya: `tools: { ...handoffTools }`, and
 * append `HAND_OFF_INSTRUCTIONS` to its instructions. The key is the tool name the model sees.
 */
export const handoffTools = { [HAND_OFF_TOOL]: handOffTool } as const;
