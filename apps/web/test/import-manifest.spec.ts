import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EnvSchema } from '@precast/shared';
import { defaultImportFor } from '../../../scripts/emit-import-manifest.mjs';

/**
 * WEB-005 — guard the AgentBase import gate contract.
 *
 * `agentbase.import.json` `requiredEnv` is DERIVED from the zod env schema by
 * `pnpm emit:import-manifest`. This test re-derives it independently from the
 * schema and asserts the committed manifest matches, so the two can't drift
 * (add a required var to env.ts, forget to re-emit → this fails).
 */

// Mirror AgentBase's RESERVED_ENV_NAMES (env-groups.dto.ts) — never gated.
const RESERVED = new Set([
  'AGENT_API_TOKEN',
  'AGENT_INBOUND_TOKEN',
  'PORT',
  'MASTRA_PORT',
  'MASTRA_HOST',
]);

function requiredFromSchema(): string[] {
  const shape = (EnvSchema as unknown as { shape: Record<string, { isOptional(): boolean }> })
    .shape;
  return Object.entries(shape)
    .filter(([, field]) => !field.isOptional())
    .map(([name]) => name)
    .filter((name) => !RESERVED.has(name))
    .sort();
}

const manifestPath = fileURLToPath(new URL('../../../agentbase.import.json', import.meta.url));
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { requiredEnv?: string[] };

describe('agentbase.import.json requiredEnv', () => {
  it('is present and lists at least DATABASE_URL', () => {
    expect(Array.isArray(manifest.requiredEnv)).toBe(true);
    expect(manifest.requiredEnv).toContain('DATABASE_URL');
  });

  it('matches the required set derived from the env schema (run `pnpm emit:import-manifest`)', () => {
    expect([...(manifest.requiredEnv ?? [])].sort()).toEqual(requiredFromSchema());
  });

  it('never gates on AgentBase-reserved names', () => {
    for (const name of manifest.requiredEnv ?? []) expect(RESERVED.has(name)).toBe(false);
  });
});

// TOOL-COMPUTER-ANY-AGENT (v0.13.0): an agent that asks for the member's Computer must stay
// addressable from Raya, whatever its id.
describe('emit-import-manifest defaultImport', () => {
  const computer = (agents: string[]) => ({ computer: { agents } });
  it('stays orchestrator-only without a Computer request', () => {
    expect(defaultImportFor({}, 'crew-orchestrator')).toBe('orchestrator-only');
  });
  it('registers the full crew for example-agent and for a project’s own agent', () => {
    expect(defaultImportFor(computer(['example-agent']), 'crew-orchestrator')).toBe('full-crew');
    expect(defaultImportFor(computer(['chiron']), 'crew-orchestrator')).toBe('full-crew');
  });
  it('keeps the template builder and the orchestrator itself flat', () => {
    expect(defaultImportFor(computer(['scaffold-builder']), 'crew-orchestrator')).toBe(
      'orchestrator-only',
    );
    expect(defaultImportFor(computer(['crew-orchestrator']), 'crew-orchestrator')).toBe(
      'orchestrator-only',
    );
  });
});
