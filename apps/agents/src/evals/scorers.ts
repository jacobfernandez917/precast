import { createScorer } from '@mastra/core/evals';
import type { ScorerRunOutputForAgent } from '@mastra/core/evals';

/**
 * Scorers for agent evals. Each checks something no type checker or lint rule can: what an agent
 * actually says. Code scorers are free and deterministic; add an LLM-judged scorer (a `judge`
 * model with prompt-based steps) only for qualities code cannot decide, such as tone or accuracy.
 */

/** Everything the agent said in a run, in order. @public for a project's own scorers */
export function replyText(output: ScorerRunOutputForAgent): string {
  return output
    .filter((m) => m.role === 'assistant')
    .flatMap((m) => m.content.parts ?? [])
    .map((p) => (p.type === 'text' ? p.text : ''))
    .join('');
}

/** The agent answered with some text. */
export const answers = createScorer({
  id: 'answers',
  description: 'The agent replies with text.',
  type: 'agent',
}).generateScore(({ run }) => (replyText(run.output).trim() ? 1 : 0));

/**
 * The house rules for what a person reads (CLAUDE.md §4.0): no configuration names, placeholder
 * text, internal tool names or stack traces in a reply.
 */
const INTERNALS = [
  /\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/, // FOO_BAR: an environment variable
  /\b(?:TODO|FIXME)\b|lorem ipsum/i,
  /\b(?:exampleTool|show_card|hand_off)\b/,
  /\bat .+\(.+:\d+:\d+\)/, // a stack frame
];

export const plainLanguage = createScorer({
  id: 'plain-language',
  description: 'The reply holds no configuration names, placeholders, tool names or stack traces.',
  type: 'agent',
}).generateScore(({ run }) => {
  const text = replyText(run.output);
  return INTERNALS.some((re) => re.test(text)) ? 0 : 1;
});
