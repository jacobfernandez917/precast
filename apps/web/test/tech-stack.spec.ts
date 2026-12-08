import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * WEB-052: docs/TECH_STACK.md is the authoritative inventory (CLAUDE.md §4.8), so it is checked
 * against the manifests instead of trusted. Every direct dependency of every workspace package is
 * a row in one of its `| Dependency | Version | … |` tables, the version a row gives has the same
 * major as the manifest (major.minor below 1.0), and no row names a package nothing depends on.
 *
 * A first cell may group packages: `react / react-dom`, `@opentelemetry/exporter-{trace,logs}-otlp-http`,
 * `@opentelemetry/instrumentation-http / -undici` and `@opentelemetry/api / api-logs`, with one
 * version for all or one per name (`^0.221 / ^0.31`). A trailing `(dev)` is a note.
 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const MANIFESTS = [
  'package.json',
  'apps/web/package.json',
  'apps/agents/package.json',
  'packages/shared/package.json',
  'packages/a2ui/package.json',
];

type Manifest = { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };

function expandNames(cell: string): string[] {
  const out: string[] = [];
  let first = '';
  for (const raw of cell
    .replace(/\(dev\)/g, '')
    .split(' / ')
    .map((s) => s.trim())) {
    let name = raw;
    if (first && name.startsWith('-')) name = first.slice(0, first.lastIndexOf('-')) + name;
    else if (first.startsWith('@') && !name.startsWith('@'))
      name = `${first.split('/')[0]}/${name}`;
    const brace = /\{([^}]+)\}/.exec(name);
    const names = brace
      ? (brace[1] ?? '').split(',').map((part) => name.replace(brace[0], part.trim()))
      : [name];
    if (!first) first = names[0] ?? '';
    out.push(...names);
  }
  return out;
}

/** The comparable part of a version: the major, or major.minor below 1.0. */
function versionKey(spec: string): string | null {
  const m = /(\d+)(?:\.(\d+))?/.exec(spec);
  if (!m) return null;
  return m[1] === '0' ? `0.${m[2] ?? '0'}` : (m[1] ?? null);
}

function documentedVersions(markdown: string): Map<string, string | null> {
  const rows = new Map<string, string | null>();
  let inTable = false;
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('|')) {
      inTable = false;
      continue;
    }
    const cells = line
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (/^Dependency$/.test(cells[0] ?? '') && /^Version$/.test(cells[1] ?? '')) {
      inTable = true;
      continue;
    }
    if (!inTable || /^-+$/.test(cells[0] ?? '')) continue;
    const names = expandNames(cells[0] ?? '');
    const versions = (cells[1] ?? '').split(' / ').map((v) => v.trim());
    names.forEach((name, i) => {
      const version = versions.length === names.length ? versions[i] : versions[0];
      rows.set(name, version && /\d/.test(version) ? version : null);
    });
  }
  return rows;
}

function manifests(): Array<{ file: string; deps: Record<string, string> }> {
  return MANIFESTS.map((file) => {
    const json = JSON.parse(readFileSync(join(REPO_ROOT, file), 'utf8')) as Manifest;
    return { file, deps: { ...json.dependencies, ...json.devDependencies } };
  });
}

const documented = documentedVersions(readFileSync(join(REPO_ROOT, 'docs/TECH_STACK.md'), 'utf8'));

describe('TECH_STACK.md inventory', () => {
  it('expands grouped first cells', () => {
    expect(expandNames('react / react-dom')).toEqual(['react', 'react-dom']);
    expect(expandNames('hono (dev)')).toEqual(['hono']);
    expect(expandNames('@opentelemetry/exporter-{trace,logs}-otlp-http')).toEqual([
      '@opentelemetry/exporter-trace-otlp-http',
      '@opentelemetry/exporter-logs-otlp-http',
    ]);
    expect(expandNames('@opentelemetry/instrumentation-http / -undici')).toEqual([
      '@opentelemetry/instrumentation-http',
      '@opentelemetry/instrumentation-undici',
    ]);
    expect(expandNames('@opentelemetry/api / api-logs')).toEqual([
      '@opentelemetry/api',
      '@opentelemetry/api-logs',
    ]);
    expect(expandNames('kysely / pg')).toEqual(['kysely', 'pg']);
    expect(versionKey('^16.3.1')).toBe('16');
    expect(versionKey('^0.221.0')).toBe('0.221');
    expect(versionKey('workspace:*')).toBeNull();
  });

  it('documents every direct dependency', () => {
    const missing = manifests().flatMap(({ file, deps }) =>
      Object.entries(deps)
        .filter(([name, spec]) => !spec.startsWith('workspace:') && !documented.has(name))
        .map(([name]) => `${file}: ${name}`),
    );
    expect(missing, 'add a row to docs/TECH_STACK.md (CLAUDE.md §4.8)').toEqual([]);
  });

  it('gives each documented version the major the manifests install', () => {
    const wrong: string[] = [];
    for (const { file, deps } of manifests()) {
      for (const [name, spec] of Object.entries(deps)) {
        const doc = documented.get(name);
        if (!doc || spec.startsWith('workspace:')) continue;
        if (versionKey(doc) !== versionKey(spec))
          wrong.push(`${file}: ${name} ${spec}, doc ${doc}`);
      }
    }
    expect(wrong, 'update the version in docs/TECH_STACK.md').toEqual([]);
  });

  it('names no package nothing depends on', () => {
    const all = new Set(manifests().flatMap(({ deps }) => Object.keys(deps)));
    const stale = [...documented.keys()].filter((name) => !all.has(name));
    expect(stale, 'remove the row, or add the dependency').toEqual([]);
  });
});
