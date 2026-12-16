import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
function run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: capture ? 'pipe' : 'inherit',
  });
  if (result.error) process.stderr.write(`${result.error.message}\n`);
  if (result.status !== 0) process.exit(result.status ?? 1);
  return result.stdout;
}

// Deliberately generate even if a previous commit ran the check.
run(process.execPath, ['scripts/docs-sync.mjs']);
run(process.execPath, ['scripts/docs-sync.mjs', '--check']);
const changes = run(
  'git',
  ['status', '--porcelain', '--', 'docs/public', 'apps/web/content/docs', 'docs/.site-sync.json'],
  true,
);
if (changes.trim()) {
  process.stderr.write('Commit and push the generated documentation before opening the PR.\n');
  process.exit(1);
}
run('gh', ['pr', 'create', ...process.argv.slice(2)]);
