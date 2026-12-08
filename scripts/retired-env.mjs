/**
 * Variables Precast no longer reads, removed from a project's `.env` so a new project never
 * carries them.
 *
 * `pnpm bootstrap` writes `.env` from `.env.example` when there is none, and that template only
 * holds what the apps read. An existing `.env` is kept (a re-run, or one made by hand), so it is
 * cleaned here instead: a leftover `ANTHROPIC_API_KEY` or `KEYCLOAK_ADMIN_PASSWORD` is a secret
 * that does nothing, and a stale `COMPOSE_PROFILES` misleads whoever reads the file next.
 *
 * When a release stops reading a variable, add it here (CLAUDE.md §4.4). A variable that is
 * still read, even as a deprecated alias such as `ENABLE_AGENTBASE`, does not belong here.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { restrictEnvFile } from './local-secrets.mjs';

export const RETIRED_ENV = [
  // v0.10.0: models come from the AgentBase gateway only; no vendor key is read.
  'ANTHROPIC_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'XAI_API_KEY',
  'MISTRAL_API_KEY',
  'DEEPSEEK_API_KEY',
  'GROQ_API_KEY',
  'CEREBRAS_API_KEY',
  'PERPLEXITY_API_KEY',
  'OPENROUTER_API_KEY',
  'AI_GATEWAY_API_KEY',
  'DEFAULT_LLM_MODEL',
  // v0.11.0: no Docker Compose stack or local Keycloak; two ports instead of host mappings.
  'AGENTS_HOST_PORT',
  'WEB_HOST_PORT',
  'KEYCLOAK_HOST_PORT',
  'KEYCLOAK_TOKEN_ISSUER_URI',
  'KEYCLOAK_CLIENT_ID',
  'KEYCLOAK_CLIENT_SECRET',
  'KEYCLOAK_ADMIN',
  'KEYCLOAK_ADMIN_PASSWORD',
  'COMPOSE_PROFILES',
];

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/;

/** `.env` text without the retired assignments, and the names it dropped. Comments are kept. */
export function dropRetiredEnv(text) {
  const retired = new Set(RETIRED_ENV);
  const dropped = [];
  const kept = text.split('\n').filter((line) => {
    const name = ASSIGNMENT.exec(line)?.[1];
    if (!name || !retired.has(name)) return true;
    if (!dropped.includes(name)) dropped.push(name);
    return false;
  });
  return { text: kept.join('\n'), dropped };
}

/** Rewrites `envPath` in place when it holds retired variables; returns their names. */
export function dropRetiredEnvFile(envPath) {
  if (!existsSync(envPath)) return [];
  const { text, dropped } = dropRetiredEnv(readFileSync(envPath, 'utf8'));
  if (dropped.length) {
    writeFileSync(envPath, text, 'utf8');
    restrictEnvFile(envPath);
  }
  return dropped;
}
