import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyTemplateRevision } from './verify-template-revision.mjs';
import {
  paths,
  readProfile,
  definitionPath,
  layoutPath,
  canonical,
  encode,
} from './composer-profile.mjs';

export const git = (root, ...args) =>
  execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: 'pipe',
    maxBuffer: 2 ** 20,
    timeout: 20000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' },
  }).trimEnd();

export function tree(root, oid) {
  if (!/^[a-f0-9]{40}$/.test(oid)) throw Error('Use a full commit SHA');
  const files = {};
  const rows = git(root, 'ls-tree', '-rz', oid, '--', ...paths)
    .split('\0')
    .filter(Boolean);
  for (const row of rows) {
    const [mode, path] = row.split('\t');
    if (!paths.includes(path) || !mode.startsWith('100644 blob '))
      throw Error('Only regular non-executable text entries are supported');
    files[path] = execFileSync('git', ['--no-replace-objects', 'show', oid + ':' + path], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 262144,
      stdio: 'pipe',
    });
  }
  return files;
}
export function openCheckout(root, binding, oid) {
  if (
    !binding.remote ||
    !binding.repositoryId ||
    !binding.organizationId ||
    !binding.branch ||
    binding.path !== definitionPath ||
    !/^[a-f0-9]{40}$/.test(oid)
  )
    throw Error('Incomplete handoff');
  verifyTemplateRevision(root, oid, binding.branch, binding.remote);
  const head = git(root, 'ls-remote', '--refs', 'origin', 'refs/heads/' + binding.branch);
  if (head !== oid + '\trefs/heads/' + binding.branch)
    throw Error('Branch moved. Keep your draft and compare the new checkpoint.');
  if (binding.provider === 'local') {
    if (
      realpathSync(binding.remote) !== binding.remote ||
      git(binding.remote, 'config', '--local', 'composer.repositoryId') !== binding.repositoryId ||
      git(binding.remote, 'config', '--local', 'composer.organizationId') !== binding.organizationId
    )
      throw Error('Wrong repository or organization');
  } else throw Error('Use a verified provider binding for remote repositories');
  return readProfile(tree(root, oid), binding);
}

// Only approved visual fields may change. Code owns registration, source,
// the typed contract and the lock. Layout and execution compare independently.
export function visualChanges(files, binding, proposal) {
  const current = readProfile(files, binding);
  const next = {
    ...files,
    [definitionPath]: encode(proposal.def),
    [layoutPath]: encode(proposal.layout),
  };
  const parsed = readProfile(next, binding);
  if (canonical(parsed.def.tools) !== canonical(current.def.tools))
    throw Error('Change tool registration in code');
  const result = {};
  if (canonical(parsed.def) !== canonical(current.def))
    result[definitionPath] = next[definitionPath];
  if (canonical(parsed.layout) !== canonical(current.layout)) result[layoutPath] = next[layoutPath];
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , file, oid] = process.argv;
  if (!file || !oid)
    throw Error('Supply a trusted binding file outside the checkout and its exact checkpoint');
  const binding = JSON.parse(readFileSync(file, 'utf8'));
  const { def } = openCheckout(process.cwd(), binding, oid);
  console.log(
    JSON.stringify({
      agentId: def.agentId,
      branch: binding.branch,
      commit: oid,
      tools: def.tools.map((t) => t.id),
      edges: def.edges.map((e) => e.id),
      status: 'Saved to branch',
    }),
  );
}
