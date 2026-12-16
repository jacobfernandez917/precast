import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const command = input.tool_input?.command;
if (typeof command === 'string' && /\bgh\s+pr\s+create\b/.test(command)) {
  process.stderr.write(
    'Generate the public docs from the project references and code changes, then use pnpm pr:create. This runs the docs check before GitHub creates the PR.\n',
  );
  process.exitCode = 2;
}
