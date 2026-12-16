import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

test('generates only approved files, detects input drift, and removes a retired guide', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'precast-docs-sync-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, body) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  };
  mkdirSync(join(root, 'scripts'));
  copyFileSync(new URL('./docs-sync.mjs', import.meta.url), join(root, 'scripts/docs-sync.mjs'));
  const run = (flag) =>
    spawnSync(process.execPath, ['scripts/docs-sync.mjs', ...(flag ? [flag] : [])], {
      cwd: root,
      encoding: 'utf8',
    });
  put('docs/public/index.mdx', '# Get started');
  put('docs/public/retired.mdx', '# Old workflow');
  put('docs/PRD.md', 'Internal fixture');
  put('apps/web/app/page.tsx', 'export default function Page() {}');
  assert.equal(run('--check').status, 1);
  assert.equal(run().status, 0);
  assert.equal(run('--check').status, 0);
  assert.equal(
    readFileSync(join(root, 'apps/web/content/docs/index.mdx'), 'utf8'),
    '# Get started',
  );
  assert.throws(() => readFileSync(join(root, 'apps/web/content/docs/PRD.md')));
  put('docs/PRD.md', 'Changed internal fixture');
  assert.equal(run('--check').status, 1);
  assert.equal(run('--content-only').status, 0);
  assert.equal(run().status, 0);
  put('apps/web/app/page.tsx', 'export default function NewPage() {}');
  assert.equal(run('--check').status, 1);
  rmSync(join(root, 'docs/public/retired.mdx'));
  assert.equal(run('--content-only').status, 1);
  assert.equal(run().status, 0);
  assert.throws(() => readFileSync(join(root, 'apps/web/content/docs/retired.mdx')));
  assert.equal(run('--check').status, 0);
});
