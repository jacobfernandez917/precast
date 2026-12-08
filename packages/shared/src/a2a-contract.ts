import { z } from 'zod';

/**
 * The A2A 0.3 wire contract between the web app and the agents: the `message/send` request the
 * web app builds, and the reply it can read. Both sides are tested against these schemas (WEB-056
 * for the web app's client, AGT-059 for Mastra's real A2A server), so a change on either side that
 * the other cannot handle fails a test instead of a chat turn. Only the fields one side relies on
 * are listed; anything else passes through.
 */
const TextPart = z.object({ kind: z.literal('text'), text: z.string() }).passthrough();
const DataPart = z.object({ kind: z.literal('data'), data: z.unknown() }).passthrough();
const FilePart = z.object({ kind: z.literal('file') }).passthrough();
const Part = z.discriminatedUnion('kind', [TextPart, DataPart, FilePart]);

export const A2A_TASK_STATES = [
  'submitted',
  'working',
  'input-required',
  'completed',
  'canceled',
  'failed',
  'rejected',
  'auth-required',
  'unknown',
] as const;

export const A2aMessageSendRequest = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string().min(1), z.number()]),
  method: z.enum(['message/send', 'message/stream']),
  params: z
    .object({
      message: z
        .object({
          kind: z.literal('message'),
          role: z.literal('user'),
          messageId: z.string().min(1),
          /** Mastra's memory thread. */
          contextId: z.string().min(1).optional(),
          parts: z.array(Part).min(1),
          /** `resourceId` scopes memory; Mastra falls back to the agent id without it. */
          metadata: z
            .object({ resourceId: z.string().min(1).optional() })
            .passthrough()
            .optional(),
        })
        .passthrough(),
    })
    .passthrough(),
});

const AgentMessage = z
  .object({
    kind: z.literal('message'),
    role: z.literal('agent'),
    parts: z.array(Part),
    contextId: z.string().optional(),
  })
  .passthrough();

const Task = z
  .object({
    kind: z.literal('task'),
    id: z.string().min(1),
    contextId: z.string().optional(),
    status: z.object({ state: z.enum(A2A_TASK_STATES) }).passthrough(),
    artifacts: z.array(z.object({ parts: z.array(Part) }).passthrough()).optional(),
    history: z
      .array(z.object({ role: z.enum(['user', 'agent']), parts: z.array(Part) }).passthrough())
      .optional(),
  })
  .passthrough();

export const A2aMessageSendResponse = z.union([
  z.object({
    jsonrpc: z.literal('2.0'),
    id: z.union([z.string(), z.number(), z.null()]),
    result: z.discriminatedUnion('kind', [Task, AgentMessage]),
  }),
  z.object({
    jsonrpc: z.literal('2.0'),
    id: z.union([z.string(), z.number(), z.null()]),
    error: z.object({ code: z.number(), message: z.string() }).passthrough(),
  }),
]);
