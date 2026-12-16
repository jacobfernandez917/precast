import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = 'docs/public';
const output = 'apps/web/content/docs';
const review = 'docs/.site-sync.json';
const mode = process.argv[2];

function files(dir, include) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { withFileTypes: true })
    .flatMap((entry) => {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return files(file, include);
      return entry.isFile() && include(file) ? [file] : [];
    })
    .sort();
}

const content = (file) => /(?:\.mdx?$|\/meta\.json$)/.test(file);
const ignoredDoc = /(?:\/public\/|\/fixtures\/|\/archive\/)/;
const referenceName =
  /(?:^|\/)(?:[^/]*[-_ ])?(?:prd|srs|ui[-_ ]?ux|design[-_ ]?system)(?:[-_ .]|$)/i;
const projectSource = (file) =>
  /\.(?:[cm]?[jt]sx?|css|json)$/.test(file) &&
  !/\.(?:spec|test)\./.test(file) &&
  !file.includes('/docs/');
const sources = files(source, content);

if (!sources.some((file) => /\/index\.mdx?$/.test(file) && dirname(file) === source)) {
  process.stderr.write('Add docs/public/index.mdx before generating /docs.\n');
  process.exit(1);
}

const expected = new Map(
  sources.map((file) => [output + file.slice(source.length), readFileSync(join(root, file))]),
);
const stale = files(output, content).filter((file) => !expected.has(file));
const changed = [...expected].filter(
  ([file, body]) => !existsSync(join(root, file)) || !body.equals(readFileSync(join(root, file))),
);

if (mode !== '--content-only') {
  const hash = createHash('sha256');
  const inputs = [
    ...sources,
    ...files('docs', (file) => !ignoredDoc.test(file) && referenceName.test(file)),
    ...files('apps/web/app', projectSource),
    ...files('apps/agents/src', projectSource),
    ...files('packages/shared/src', projectSource),
  ].sort();
  for (const file of inputs) {
    const checksum = createHash('sha256')
      .update(readFileSync(join(root, file)))
      .digest('hex');
    hash.update(`${file}\0${checksum}\n`);
  }
  const state = JSON.stringify({ version: 1, reviewedInputs: hash.digest('hex') }, null, 2) + '\n';
  if (!existsSync(join(root, review)) || readFileSync(join(root, review), 'utf8') !== state) {
    changed.push([review, state]);
  }
}

if (mode === '--check' || mode === '--content-only') {
  if (changed.length || stale.length) {
    process.stderr.write(
      'Public docs are out of sync. Review the PRD, SRS, UI/UX references and implementation, update docs/public, then run pnpm docs:generate and commit the outputs.\n',
    );
    process.exitCode = 1;
  }
} else if (mode === undefined) {
  for (const [file, body] of changed) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), body);
  }
  for (const file of stale) unlinkSync(join(root, file));
  process.stdout.write(`Generated /docs from ${sources.length} public source files.\n`);
} else {
  process.stderr.write('Usage: node scripts/docs-sync.mjs [--check|--content-only]\n');
  process.exitCode = 1;
}
