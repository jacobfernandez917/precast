import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runEvals } from '@mastra/core/evals';
import { InMemoryStore } from '@mastra/core/storage';
import { describe, expect, it } from 'vitest';
import { createExampleAgent } from '../mastra/agents/example-agent';
import { resolveAgentModel } from '../mastra/lib/agentbase-model';
import { createAgentMemory } from '../mastra/lib/memory';
import { withCassette } from '../mastra/lib/model-cassette';
import { answers, plainLanguage } from './scorers';

/**
 * Evals for the example agent: real prompts, scored. `pnpm test` leaves them out. `pnpm evals` replays the recorded model
 * answers in cassettes/, so it runs offline and gives the same result every time; `pnpm
 * evals:record` asks the AgentBase model again and saves the answers. Replace these with cases
 * for your own agents: the prompts people will really send, and the scorers that matter for them.
 */
const CASSETTE = fileURLToPath(new URL('./cassettes/example-agent.json', import.meta.url));
const mode = process.env.PRECAST_EVAL_MODE === 'record' ? 'record' : 'replay';
const recorded = mode === 'record' || existsSync(CASSETTE);

describe('example agent evals', () => {
  it.skipIf(!recorded)(
    'answers briefly, in plain language',
    async () => {
      const agent = await createExampleAgent();
      // Same memory settings, kept in this process, so evals never touch the database.
      agent.__setMemory(createAgentMemory(new InMemoryStore()));
      agent.__updateModel({
        model: withCassette(resolveAgentModel('example-agent'), { file: CASSETTE, mode }),
      });

      const result = await runEvals({
        target: agent,
        data: [
          { input: 'Hello! What can you help me with?' },
          { input: 'Echo the word "ready" back to me.' },
        ],
        scorers: [],
        gates: [answers, plainLanguage],
      });

      expect(result.verdict, JSON.stringify(result.scores)).toBe('passed');
    },
    180_000,
  );
});
