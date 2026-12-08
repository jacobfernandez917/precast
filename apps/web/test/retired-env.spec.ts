import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RETIRED_ENV, dropRetiredEnv, dropRetiredEnvFile } from '../../../scripts/retired-env.mjs';

/**
 * WEB-049: a new project never carries variables Precast no longer reads. `.env.example` holds
 * none of them, nothing reads them, and `pnpm bootstrap` strips them from a `.env` it keeps
 * (a re-run, or one that already existed), leaving every other line and value as it was.
 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

function sourceText(paths: string[]): string {
  const out: string[] = [];
  const walk = (p: string) => {
    const full = join(REPO_ROOT, p);
    if (statSync(full).isDirectory()) {
      for (const name of readdirSync(full)) {
        if (name !== 'node_modules' && !name.startsWith('.')) walk(join(p, name));
      }
    } else if (
      /\.(ts|tsx|mjs|js)$/.test(p) &&
      !/\.(spec|test)\.[a-z]+$/.test(p) &&
      !p.endsWith('retired-env.mjs')
    ) {
      out.push(readFileSync(full, 'utf8'));
    }
  };
  paths.forEach(walk);
  return out.join('\n');
}

describe('retired env variables', () => {
  it('none is in .env.example', () => {
    const template = readFileSync(join(REPO_ROOT, '.env.example'), 'utf8');
    const present = RETIRED_ENV.filter((name) => new RegExp(`\\b${name}\\b`).test(template));
    expect(present, 'a retired variable is back in the template').toEqual([]);
  });

  it('none is read by the apps, the shared package or the scripts', () => {
    const src = sourceText([
      'apps/agents/src',
      'apps/web/app',
      'apps/web/instrumentation.ts',
      'apps/web/next.config.ts',
      'packages/shared/src',
      'scripts',
    ]);
    const read = RETIRED_ENV.filter((name) => new RegExp(`\\b${name}\\b`).test(src));
    expect(read, 'read again: take it out of RETIRED_ENV').toEqual([]);
  });

  it('dropRetiredEnv removes only retired assignments and keeps every other line', () => {
    const before = [
      '# ── Model ──',
      'AGENTBASE_LLM_MODEL=anthropic/claude-sonnet-5',
      'ANTHROPIC_API_KEY=sk-old',
      'export OPENAI_API_KEY=sk-older',
      '# KEYCLOAK_ADMIN=admin',
      'ENABLE_AGENTBASE=1',
      'COMPOSE_PROFILES=agents,web',
      'DATABASE_URL=postgresql://u:p@h:5432/d?sslmode=require',
      '',
    ].join('\n');
    const { text, dropped } = dropRetiredEnv(before);
    expect(dropped).toEqual(['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'COMPOSE_PROFILES']);
    expect(text).toBe(
      [
        '# ── Model ──',
        'AGENTBASE_LLM_MODEL=anthropic/claude-sonnet-5',
        '# KEYCLOAK_ADMIN=admin',
        'ENABLE_AGENTBASE=1',
        'DATABASE_URL=postgresql://u:p@h:5432/d?sslmode=require',
        '',
      ].join('\n'),
    );
  });

  it('dropRetiredEnvFile rewrites the file owner-only, and leaves a clean one untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'retired-env-'));
    const dirty = join(dir, '.env');
    writeFileSync(dirty, 'KEYCLOAK_ADMIN_PASSWORD=admin\nLOG_LEVEL=info\n', { mode: 0o644 });
    expect(dropRetiredEnvFile(dirty)).toEqual(['KEYCLOAK_ADMIN_PASSWORD']);
    expect(readFileSync(dirty, 'utf8')).toBe('LOG_LEVEL=info\n');
    if (process.platform !== 'win32') expect(statSync(dirty).mode & 0o777).toBe(0o600);

    const clean = join(dir, 'clean.env');
    writeFileSync(clean, 'LOG_LEVEL=info\n');
    const mtime = statSync(clean).mtimeMs;
    expect(dropRetiredEnvFile(clean)).toEqual([]);
    expect(statSync(clean).mtimeMs).toBe(mtime);
    expect(dropRetiredEnvFile(join(dir, 'missing.env'))).toEqual([]);
  });

  it('bootstrap strips them from a .env it keeps', () => {
    const bootstrap = readFileSync(join(REPO_ROOT, 'scripts/bootstrap.mjs'), 'utf8');
    expect(bootstrap).toMatch(/import \{ dropRetiredEnvFile \} from '\.\/retired-env\.mjs'/);
    expect(bootstrap).toMatch(
      /envCreated \? \[\] : dropRetiredEnvFile\(join\(rootDir, '\.env'\)\)/,
    );
  });
});
