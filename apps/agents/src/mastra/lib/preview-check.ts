import { z } from 'zod';

/** The second stdout line `start-project-preview.mjs` prints: this start's random build id. */
export const PREVIEW_BUILD_PREFIX = 'PRECAST_PREVIEW_BUILD:';

export class PreviewCheckError extends Error {
  constructor(
    readonly code:
      | 'preview_build_unreported'
      | 'preview_unreachable'
      | 'preview_sign_in_not_ready'
      | 'preview_build_mismatch',
  ) {
    super(code);
  }
}

export function previewBuild(stdout: string): string {
  const line = stdout.split('\n').find((value) => value.startsWith(PREVIEW_BUILD_PREFIX));
  const build = line?.slice(PREVIEW_BUILD_PREFIX.length).trim();
  if (!build || !/^[a-f0-9]{32}$/.test(build))
    throw new PreviewCheckError('preview_build_unreported');
  return build;
}

const healthSchema = z.object({
  status: z.string(),
  signIn: z.string().optional(),
  preview: z.string().optional(),
});

/**
 * T-351: the Computer checks the app on 127.0.0.1 only, so a public link that reaches another
 * app, or nothing, would still have passed. From outside, the public link must answer as this
 * start of this project's app: healthy, sign-in ready, and the build id it was started with.
 */
export async function checkPublicPreview(
  url: string,
  build: string,
  {
    fetch: get = fetch,
    wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    attempts = 6,
  }: {
    fetch?: typeof fetch;
    wait?: (ms: number) => Promise<void>;
    attempts?: number;
  } = {},
): Promise<void> {
  let failure: PreviewCheckError = new PreviewCheckError('preview_unreachable');
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt) await wait(5_000);
    let body: z.infer<typeof healthSchema>;
    try {
      const response = await get(`${url}/api/health`, {
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: { accept: 'application/json' },
      });
      const text = await response.text();
      if (!response.ok || text.length > 4096) throw new Error('unhealthy');
      body = healthSchema.parse(JSON.parse(text));
    } catch {
      failure = new PreviewCheckError('preview_unreachable');
      continue;
    }
    // A different build means the link reaches another app; waiting will not change that.
    if (body.preview !== build) throw new PreviewCheckError('preview_build_mismatch');
    if (body.status === 'ok' && body.signIn === 'ready') return;
    failure = new PreviewCheckError('preview_sign_in_not_ready');
  }
  throw failure;
}
