#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

function main() {
  const { values } = parseArgs({
    options: { commit: { type: 'string' }, repository: { type: 'string' } },
  });
  const { commit, repository } = values;
  if (!commit || !/^[a-f0-9]{40}$/.test(commit)) {
    throw new Error('Pass --commit with the full Git commit to package.');
  }
  if (
    !repository ||
    !/^[a-z0-9.-]+\.[a-z0-9.-]+\/[a-z0-9]+(?:[._/-][a-z0-9]+)*$/.test(repository)
  ) {
    throw new Error('Pass --repository with an authenticated registry repository, without a tag.');
  }
  const git = (args) => execFileSync('git', args, { encoding: 'utf8' });
  if (git(['cat-file', '-t', commit]).trim() !== 'commit') {
    throw new Error('The selected object must be a Git commit.');
  }
  const { webApp } = JSON.parse(git(['show', `${commit}:agentbase.import.json`]));
  if (
    typeof webApp?.dockerfile !== 'string' ||
    !/^(?:[a-zA-Z0-9_-]+\/)*Dockerfile(?:\.[a-zA-Z0-9_-]+)?$/.test(webApp.dockerfile) ||
    !/^100(?:644|755) blob /.test(git(['ls-tree', commit, '--', webApp.dockerfile]))
  ) {
    throw new Error('The commit must declare a tracked web Dockerfile in agentbase.import.json.');
  }
  const dir = mkdtempSync(join(tmpdir(), 'precast-web-'));
  try {
    const archive = join(dir, 'source.tar');
    const metadata = join(dir, 'build.json');
    git(['archive', '--format=tar', `--output=${archive}`, commit]);
    const input = openSync(archive, 'r');
    try {
      execFileSync(
        'docker',
        [
          'buildx',
          'build',
          '--platform=linux/amd64',
          '--push',
          '--file',
          webApp.dockerfile,
          '--tag',
          `${repository}:web-${commit}`,
          '--label',
          `org.opencontainers.image.revision=${commit}`,
          '--metadata-file',
          metadata,
          '-',
        ],
        { stdio: [input, 2, 2] },
      );
    } finally {
      closeSync(input);
    }
    const digest = JSON.parse(readFileSync(metadata, 'utf8'))['containerimage.digest'];
    if (!/^sha256:[a-f0-9]{64}$/.test(digest)) {
      throw new Error('The build completed without returning the pushed image digest.');
    }
    process.stdout.write(
      `${JSON.stringify({ commit, image: `${repository}@${digest}`, webApp }, null, 2)}\n`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function exitWithReason(error) {
  process.stderr.write(`❌ Web packaging failed. ${error.message}\n`);
  if (process.env.PRECAST_DEBUG === '1' && error.stack) process.stderr.write(`${error.stack}\n`);
  process.exitCode = 1;
}

Promise.resolve().then(main).catch(exitWithReason);
