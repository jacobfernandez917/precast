import { execFileSync } from 'node:child_process';

/** A commit alone cannot distinguish the approved branch from a detached tag. */
export function verifyTemplateRevision(root, expected, branch = 'develop', remote) {
  if (expected === undefined) return;
  if (!/^[a-f0-9]{40}$/.test(expected))
    throw new Error('The approved template revision must be a full commit SHA.');
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  if (git('rev-parse', '--verify', 'HEAD') !== expected)
    throw new Error(
      'The template changed after approval. Refresh the approved revision before retrying.',
    );
  if (git('rev-parse', '--show-prefix') || !branch || git('branch', '--show-current') !== branch)
    throw new Error(
      'Open the approved branch at its project root. A detached tag is not a branch.',
    );
  if (remote && git('remote', 'get-url', 'origin') !== remote)
    throw new Error('The checkout belongs to another repository.');
  if (git('status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=none'))
    throw new Error('The checkout has local edits. Keep them and use a clean checkout.');
}
