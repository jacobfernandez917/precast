import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * WEB-047: `.env.example` is grouped by the app that reads each variable (CLAUDE.md §4.4):
 * SHARED (both apps), AGENTS (apps/agents only) and WEB (apps/web only), in that order. One
 * root `.env` serves both apps, so without the groups nobody can tell which app a value
 * configures, or which values an app deployed on its own (AgentBase hosts only the agents)
 * actually needs.
 *
 * The check reads the apps' source: a variable in AGENTS must not be read by the web app, one
 * in WEB must not be read by the agents app, and one in SHARED must not be read by exactly one
 * app. `packages/shared` code (other than the env schema, which lists everything) counts as
 * both apps, since both import it. Spec files do not count.
 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const GROUPS = ['SHARED', 'AGENTS', 'WEB'] as const;
type Group = (typeof GROUPS)[number];

function parseGroups(): Map<string, Group | null> {
  const vars = new Map<string, Group | null>();
  let group: Group | null = null;
  for (const line of readFileSync(join(REPO_ROOT, '.env.example'), 'utf8').split('\n')) {
    const banner = /^# (SHARED|AGENTS|WEB): /.exec(line);
    if (banner) group = banner[1] as Group;
    const name = /^#? ?([A-Z][A-Z0-9_]+)=/.exec(line)?.[1];
    if (name) vars.set(name, group);
  }
  return vars;
}

function sourceText(paths: string[], skip: (file: string) => boolean = () => false): string {
  const out: string[] = [];
  const walk = (p: string) => {
    const full = join(REPO_ROOT, p);
    if (statSync(full).isDirectory()) {
      for (const name of readdirSync(full)) {
        if (name !== 'node_modules' && !name.startsWith('.')) walk(join(p, name));
      }
    } else if (/\.(ts|tsx|mjs|js)$/.test(p) && !/\.(spec|test)\.[a-z]+$/.test(p) && !skip(p)) {
      out.push(readFileSync(full, 'utf8'));
    }
  };
  paths.forEach(walk);
  return out.join('\n');
}

const agentsSrc = sourceText(['apps/agents/src']);
const webSrc = sourceText([
  'apps/web/app',
  'apps/web/instrumentation.ts',
  'apps/web/next.config.ts',
]);
const sharedLibSrc = sourceText(['packages/shared/src'], (p) => p.endsWith('env.ts'));
const reads = (src: string, name: string) => new RegExp(`\\b${name}\\b`).test(src);

describe('.env.example: variables grouped by the app that reads them', () => {
  const vars = parseGroups();

  it('has the SHARED, AGENTS and WEB groups, in that order', () => {
    const text = readFileSync(join(REPO_ROOT, '.env.example'), 'utf8');
    const order = [...text.matchAll(/^# (SHARED|AGENTS|WEB): /gm)].map((m) => m[1]);
    expect(order).toEqual([...GROUPS]);
  });

  it('puts every variable inside a group', () => {
    const loose = [...vars].filter(([, g]) => g === null).map(([name]) => name);
    expect(loose, 'variables above the first group banner').toEqual([]);
  });

  it.each([...parseGroups()].filter(([, g]) => g !== null))(
    '%s sits in its app group (%s)',
    (name, group) => {
      const byAgents = reads(agentsSrc, name);
      const byWeb = reads(webSrc, name);
      const byBoth = reads(sharedLibSrc, name) || (byAgents && byWeb);
      if (group === 'AGENTS') {
        expect(byWeb && !byBoth, `${name} is read by apps/web, so it is not AGENTS-only`).toBe(
          false,
        );
        expect(byBoth, `${name} is read by both apps; move it to SHARED`).toBe(false);
      }
      if (group === 'WEB') {
        expect(byAgents && !byBoth, `${name} is read by apps/agents, so it is not WEB-only`).toBe(
          false,
        );
        expect(byBoth, `${name} is read by both apps; move it to SHARED`).toBe(false);
      }
      if (group === 'SHARED') {
        expect(
          byAgents !== byWeb && !byBoth,
          `${name} is read by only one app; move it to that app's group`,
        ).toBe(false);
      }
    },
  );
});
