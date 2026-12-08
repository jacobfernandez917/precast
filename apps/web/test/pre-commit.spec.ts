import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * WEB-053: the pre-commit hook. A change to a package.json's dependencies needs
 * docs/TECH_STACK.md staged with it (a script-only change does not), and SKIP_DOC_CHECK skips
 * only the doc contract: lint-staged still runs.
 */
const HOOK = fileURLToPath(new URL('../../../.githooks/pre-commit', import.meta.url));
const DOCS = ['docs/HANDOFF.md', 'docs/PROGRESS.md', 'docs/TEST_CASES.md', 'README.md'];

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'pre-commit-'));
  const git = (...args: string[]) => {
    const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
  };
  const write = (file: string, text: string) => {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  for (const f of [...DOCS, 'docs/TECH_STACK.md']) write(f, 'start\n');
  write('package.json', JSON.stringify({ scripts: { a: 'a' }, dependencies: { zod: '^3' } }));
  git('add', '.');
  git('commit', '-qm', 'start', '--no-verify');
  const hook = (env: Record<string, string> = {}) => {
    copyFileSync(HOOK, join(dir, 'hook.sh'));
    return spawnSync('sh', ['hook.sh'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, SKIP_DOC_CHECK: '', ...env },
    });
  };
  const stage = (files: Record<string, string>) => {
    for (const [f, text] of Object.entries(files)) write(f, text);
    git('add', ...Object.keys(files));
  };
  return { dir, hook, stage, write };
}

const docs = Object.fromEntries(DOCS.map((f) => [f, 'updated\n']));

describe('pre-commit hook', () => {
  it('needs docs/TECH_STACK.md when a dependency changes', () => {
    const { hook, stage } = repo();
    stage({ ...docs, 'package.json': JSON.stringify({ dependencies: { zod: '^4' } }) });
    const r = hook();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('docs/TECH_STACK.md');
    stage({ 'docs/TECH_STACK.md': 'zod ^4\n' });
    expect(hook().status).toBe(0);
  });

  it('does not need it when only a script changes', () => {
    const { hook, stage } = repo();
    stage({
      ...docs,
      'package.json': JSON.stringify({ scripts: { b: 'b' }, dependencies: { zod: '^3' } }),
    });
    expect(hook().status).toBe(0);
  });

  it('SKIP_DOC_CHECK skips the doc contract but still runs lint-staged', () => {
    const { dir, hook, stage, write } = repo();
    write('node_modules/.bin/lint-staged', '#!/bin/sh\necho lint-staged ran\nexit 3\n');
    spawnSync('chmod', ['+x', join(dir, 'node_modules/.bin/lint-staged')]);
    stage({ 'src/a.ts': 'export {};\n' });
    const skipped = hook({ SKIP_DOC_CHECK: '1' });
    expect(skipped.stdout).toContain('bypassing documentation contract check');
    expect(skipped.stdout).toContain('lint-staged ran');
    expect(skipped.status).toBe(1);
    expect(hook({ SKIP_DOC_CHECK: '1', SKIP_LINT_STAGED: '1' }).status).toBe(0);
  });
});
