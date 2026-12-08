import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

/**
 * WEB-054: the import boundaries in eslint.boundaries.js. No app imports another app, no package
 * imports an app, and no 'use client' module imports a server-only one (type-only imports are
 * fine). Each case lints a snippet as if it lived at the given path, so nothing is written.
 */
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const eslint = new ESLint({ cwd: REPO_ROOT });

async function boundaryErrors(path: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(REPO_ROOT, path) });
  return (result?.messages ?? [])
    .filter((m) => m.ruleId?.startsWith('boundaries/'))
    .map((m) => m.ruleId ?? '');
}

describe('import boundaries', () => {
  it.each([
    ['apps/web/app/x.ts', "export { mastra } from '../../agents/src/mastra/index';"],
    ['apps/web/app/x.ts', "export * from '@precast/agents';"],
    ['apps/agents/src/x.ts', "export const l = () => import('../../web/app/lib/logger');"],
    [
      'packages/shared/src/x.ts',
      "export { isLocalAgents } from '../../../apps/web/app/lib/a2a-client';",
    ],
    ['packages/a2ui/src/x.ts', "export * from '@precast/web';"],
  ])('%s may not import an app: %s', async (path, code) => {
    expect(await boundaryErrors(path, code)).toEqual(['boundaries/workspace']);
  });

  it.each([
    "import { callAgent } from './lib/a2a-client';",
    "import { auth } from './lib/auth';",
    "import { readFileSync } from 'node:fs';",
    "import pino from 'pino';",
    "import { headers } from 'next/headers';",
  ])("a 'use client' module may not import server-only code: %s", async (line) => {
    expect(await boundaryErrors('apps/web/app/Probe.tsx', `'use client';\n${line}\n`)).toEqual([
      'boundaries/client-server',
    ]);
  });

  it('allows type-only imports, server modules, sibling packages and a client auth hook', async () => {
    const ok: Array<[string, string]> = [
      [
        'apps/web/app/Probe.tsx',
        "'use client';\nimport type { A2aTransport } from './lib/a2a-client';\nimport { createAuthClient } from 'better-auth/react';\nexport const c = createAuthClient;\nexport type T = A2aTransport;\n",
      ],
      ['apps/web/app/api/x/route.ts', "export { callAgent } from '../../lib/a2a-client';"],
      ['apps/agents/src/x.ts', "export * from '@precast/shared';"],
      ['packages/shared/src/x.ts', "export * from '@precast/a2ui';"],
    ];
    for (const [path, code] of ok) expect(await boundaryErrors(path, code), path).toEqual([]);
  });
});
