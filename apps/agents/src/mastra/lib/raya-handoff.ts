import { z } from 'zod';
import type { A2aWire } from '@precast/a2ui';

/**
 * A Raya typed handoff: how an agent asks a named teammate in a Raya team to act. Raya reads one
 * data part beside the reply's text:
 *
 *   { "kind": "data", "data": { "rayaHandoff": { "v": 1, "handoffs": [
 *       { "to": "reviewer", "request": "Review the login fix in PR 42." } ] } } }
 *
 * A model cannot write a data part, so the `hand_off` tool holds each handoff for the turn and the
 * handoff middleware attaches the part to the reply. Raya decides everything else from its own
 * records (sender, team, thread, hop) and applies its chain limits and live membership check;
 * nothing in the part is trusted beyond `to` and `request`.
 *
 * Raya acts on the part only in a team with "Only explicit handoffs ask an agent" on, and its
 * prompt tells the agent which applies. Elsewhere the part is ignored and an @mention delegates.
 */

export const HAND_OFF_TOOL = 'hand_off';

/** Raya reads at most this many handoffs from one reply. */
export const MAX_HANDOFFS = 5;

/** Raya's limit on one request. */
export const MAX_HANDOFF_REQUEST_CHARS = 4000;

export const handOffInput = z.object({
  to: z
    .string()
    .trim()
    .regex(/^@?[a-z0-9][a-z0-9._-]{0,79}$/i)
    .describe("The teammate's handle, exactly as the conversation lists it, e.g. reviewer"),
  request: z
    .string()
    .trim()
    .min(1)
    .max(MAX_HANDOFF_REQUEST_CHARS)
    .describe(
      'What you need from that teammate. It is all they are sent, so make it stand on its own.',
    ),
});

export type RayaHandoff = z.infer<typeof handOffInput>;

export const HAND_OFF_INSTRUCTIONS =
  'When the conversation tells you to hand off to another agent with a rayaHandoff data part, ' +
  `call the ${HAND_OFF_TOOL} tool once per agent instead of writing that JSON, and still answer ` +
  'in text. Hand off only to agents the conversation lists, never to yourself. Where it tells you ' +
  'to delegate by writing an @handle instead, do that and do not call the tool.';

/** The handle as Raya keys it: without the `@`, lowercased. */
export function handoffHandle(to: string): string {
  return to.trim().replace(/^@/, '').toLowerCase();
}

/** One data part carrying this turn's handoffs, in the shape the caller's A2A version expects. */
export function rayaHandoffPart(handoffs: RayaHandoff[], wire: A2aWire): Record<string, unknown> {
  const data = { rayaHandoff: { v: 1, handoffs } };
  return wire === '1.0' ? { data, mediaType: 'application/json' } : { kind: 'data', data };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Append the part where Raya reads a reply's parts: the task's last artifact, else a message's
 * own parts. Raya does not read a task's status message, so a reply with neither is left
 * unchanged and this returns false. Also false for an error response.
 */
export function attachHandoffPart(payload: unknown, part: Record<string, unknown>): boolean {
  if (!isObject(payload) || payload.error || !isObject(payload.result)) return false;
  const result = payload.result;
  const r = isObject(result.task)
    ? result.task
    : isObject(result.message)
      ? result.message
      : result;
  const artifacts = Array.isArray(r.artifacts) ? r.artifacts : [];
  const last = artifacts[artifacts.length - 1];
  if (isObject(last)) {
    if (!Array.isArray(last.parts)) last.parts = [];
    (last.parts as unknown[]).push(part);
    return true;
  }
  if (Array.isArray(r.parts)) {
    r.parts.push(part);
    return true;
  }
  return false;
}
