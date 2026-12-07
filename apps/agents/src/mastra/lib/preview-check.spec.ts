import { describe, expect, it, vi } from 'vitest';
import { checkPublicPreview, previewBuild, PreviewCheckError } from './preview-check';

const URL_ = 'https://abcdefghijklmnopqrstuvwxyz.srv.us';
const BUILD = 'c'.repeat(32);
const health = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const ready = { status: 'ok', signIn: 'ready', preview: BUILD };
const code = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(PreviewCheckError);
    return (error as PreviewCheckError).code;
  }
  throw new Error('expected a refusal');
};

describe('T351-001..005 the public preview link must answer as this start of this app', () => {
  it('T351-001 passes only when the public link returns this build, healthy and ready to sign in', async () => {
    const get = vi.fn(async () => health(ready));
    await checkPublicPreview(URL_, BUILD, { fetch: get as typeof fetch, wait: async () => {} });
    expect(get).toHaveBeenCalledWith(
      `${URL_}/api/health`,
      expect.objectContaining({ redirect: 'error' }),
    );
  });
  it('T351-002 a link that reaches another app, or an older start, fails at once', async () => {
    for (const body of [
      { ...ready, preview: 'd'.repeat(32) },
      { status: 'ok', signIn: 'ready' },
    ]) {
      const get = vi.fn(async () => health(body));
      expect(
        await code(
          checkPublicPreview(URL_, BUILD, { fetch: get as typeof fetch, wait: async () => {} }),
        ),
      ).toBe('preview_build_mismatch');
      expect(get).toHaveBeenCalledTimes(1);
    }
  });
  it('T351-003 an unreachable or unreadable link is retried, then refused', async () => {
    for (const answer of [
      () => Promise.reject(new Error('ECONNREFUSED')),
      () => Promise.resolve(health('<html>tunnel error</html>', 502)),
      () => Promise.resolve(health('not json')),
      () => Promise.resolve(health('x'.repeat(5000))),
    ]) {
      const wait = vi.fn(async () => {});
      const get = vi.fn(answer);
      expect(
        await code(checkPublicPreview(URL_, BUILD, { fetch: get as typeof fetch, wait })),
      ).toBe('preview_unreachable');
      expect(get).toHaveBeenCalledTimes(6);
      expect(wait).toHaveBeenCalledTimes(5);
    }
  });
  it('T351-004 this app answering before sign-in is ready waits, and a late recovery passes', async () => {
    const starting = { ...ready, status: 'ok', signIn: 'starting' };
    const stuck = vi.fn(async () => health(starting));
    expect(
      await code(
        checkPublicPreview(URL_, BUILD, { fetch: stuck as typeof fetch, wait: async () => {} }),
      ),
    ).toBe('preview_sign_in_not_ready');
    const late = vi
      .fn()
      .mockResolvedValueOnce(health(starting))
      .mockRejectedValueOnce(new Error('reset'))
      .mockResolvedValue(health(ready));
    await checkPublicPreview(URL_, BUILD, { fetch: late as typeof fetch, wait: async () => {} });
    expect(late).toHaveBeenCalledTimes(3);
  });
  it('T351-005 the build id comes only from its own well-formed stdout line', () => {
    expect(previewBuild(`PRECAST_PROJECT_PREVIEW:{}\nPRECAST_PREVIEW_BUILD:${BUILD}\n`)).toBe(
      BUILD,
    );
    for (const stdout of [
      'PRECAST_PROJECT_PREVIEW:{}',
      'PRECAST_PREVIEW_BUILD:short',
      `PRECAST_PREVIEW_BUILD:${'C'.repeat(32)}`,
      `note PRECAST_PREVIEW_BUILD:${BUILD}`,
    ])
      expect(() => previewBuild(stdout)).toThrow(PreviewCheckError);
  });
});
