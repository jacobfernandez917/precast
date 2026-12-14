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
  it('ships an explicit Imported profile of AgentBase Agent Manifest v1', () => {
    expect(manifest).toMatchObject({
      manifestVersion: 1,
      kind: 'imported',
      dockerfile: 'apps/agents/Dockerfile',
      authEnv: 'AGENT_API_TOKEN',
    });
  });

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

// T-341: the Scaffold Builder's ordinary Computer request names its setup credential alias, so a
// fresh import asks for it; the name only, never a value, and for no other agent.
describe('WEB-048 agentbase.import.json asks for the setup credential by name', () => {
  const computer = (manifest as { computer?: { agents: string[]; needs: Record<string, unknown> } })
    .computer!;
  it('requests exactly precast_project_setup, for the Scaffold Builder only', () => {
    expect(computer.agents).toEqual(['scaffold-builder']);
    expect(computer.needs.secretAliases).toEqual([
      { alias: 'precast_project_setup', reason: expect.any(String) },
    ]);
  });
  it('carries no value: only an alias and a reason, with no credential fields', () => {
    const text = JSON.stringify(computer.needs.secretAliases);
    for (const key of ['clientSecret', 'clientId', 'value', 'token', 'password', 'applicationId'])
      expect(text).not.toContain(key);
  });
});
