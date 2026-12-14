import { randomUUID } from 'node:crypto';
import {
  currentAgentBaseProof,
  currentChannel,
  takePendingSlackScaffold,
} from '../lib/request-context';
import { scaffoldProject, scaffoldProjectInput } from '../tools/scaffold-project';
import { attachHandoffPart } from '../lib/raya-handoff';

const requestPrefix = 'precast-slack-approved:v1:';
const resultPrefix = 'precast-slack-result:v1:';

interface Context {
  req: { path: string; method: string; raw: Request };
  res: Response;
}

export function createSlackScaffoldMiddleware(build = scaffoldProject) {
  return async (context: Context, next: () => Promise<void>) => {
    if (context.req.method !== 'POST' || context.req.path !== '/api/a2a/scaffold-builder')
      return next();
    if (currentChannel()?.provider === 'slack') {
      await next();
      const request = takePendingSlackScaffold();
      if (!request || !context.res.headers.get('content-type')?.includes('application/json'))
        return;
      const body = await context.res
        .clone()
        .json()
        .catch(() => null);
      if (
        !attachHandoffPart(body, { kind: 'data', data: { agentbase: { slackScaffold: request } } })
      )
        return;
      const headers = new Headers(context.res.headers);
      headers.delete('content-length');
      context.res = new Response(JSON.stringify(body), { status: context.res.status, headers });
      return;
    }
    const proof = currentAgentBaseProof();
    if (!proof.agentbaseChain || !proof.rayaUserDelegation) return next();

    const payload = await context.req.raw
      .clone()
      .json()
      .catch(() => null);
    const parts = payload?.params?.message?.parts;
    if (payload?.method !== 'message/send' || !Array.isArray(parts) || parts.length !== 1)
      return next();
    const text = parts[0]?.text;
    if (typeof text !== 'string' || !text.startsWith(requestPrefix)) return next();

    let result: { state: string; previewUrl?: string } = { state: 'failed' };
    try {
      if (text.length <= 13_000) {
        const input = scaffoldProjectInput.parse(JSON.parse(text.slice(requestPrefix.length)));
        if (!input.prdId) {
          const built = await build(input);
          result =
            built.state === 'succeeded'
              ? { state: 'succeeded', ...(built.preview && { previewUrl: built.preview.url }) }
              : { state: built.state === 'recovery_required' ? 'recovery_required' : 'blocked' };
        }
      }
    } catch {
      // Report only the state across Slack. Computer activity retains the private error.
    }
    context.res = Response.json({
      jsonrpc: '2.0',
      id: payload.id ?? null,
      result: {
        kind: 'message',
        role: 'agent',
        messageId: randomUUID(),
        contextId: payload.params.message.contextId,
        parts: [{ kind: 'text', text: resultPrefix + JSON.stringify(result) }],
      },
    });
  };
}

export const slackScaffoldMiddleware = createSlackScaffoldMiddleware();
