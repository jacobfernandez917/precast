import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../app/api/ready/route';
import { appOrigin } from '../app/lib/app-origin';

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('BETTER_AUTH_URL', undefined);
  vi.stubEnv('AGENTBASE_WEB_URL', undefined);
  vi.stubEnv('WEB_PORT', undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe('web app origin', () => {
  it('prefers an explicit URL, normalizes it, and recognizes differing origins', () => {
    vi.stubEnv('BETTER_AUTH_URL', ' https://app.example.test/ ');
    vi.stubEnv('AGENTBASE_WEB_URL', 'https://managed.example.test');
    expect(appOrigin()).toEqual({
      origin: 'https://app.example.test',
      source: 'BETTER_AUTH_URL',
      conflicting: true,
    });
    vi.stubEnv('AGENTBASE_WEB_URL', 'https://app.example.test:443');
    expect(appOrigin()).toMatchObject({ conflicting: false });
    vi.stubEnv('AGENTBASE_WEB_URL', undefined);
    expect(appOrigin()).toMatchObject({ origin: 'https://app.example.test', conflicting: false });
  });

  it('uses the hosted runtime address when the override is blank', () => {
    vi.stubEnv('BETTER_AUTH_URL', '  ');
    vi.stubEnv('AGENTBASE_WEB_URL', 'https://preview.example.test/');
    expect(appOrigin()).toMatchObject({
      origin: 'https://preview.example.test',
      source: 'AGENTBASE_WEB_URL',
    });
  });

  it('uses the loopback default only in development', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(appOrigin()).toMatchObject({ origin: 'http://localhost:45001', source: 'development' });
    vi.stubEnv('WEB_PORT', '45007');
    expect(appOrigin()).toMatchObject({ origin: 'http://localhost:45007' });
    vi.stubEnv('NODE_ENV', 'test');
    expect(appOrigin()).toEqual({ origin: null, reason: 'missing-url' });
  });

  it.each(['http://localhost:45001/', 'http://app.agentbase-apps.localhost/'])(
    'accepts HTTP on the localhost exception (%s)',
    (url) => {
      vi.stubEnv('AGENTBASE_WEB_URL', url);
      expect(appOrigin()).toMatchObject({ origin: url.slice(0, -1) });
    },
  );

  it.each([
    'http://example.test',
    'https://localhost.evil.test/path',
    'http://notlocalhost',
    '//example.test',
    'https:///example.test',
    'ftp://example.test',
    'https://user@example.test',
    'https://example.test/path/..',
    'https://example.test/?',
    'https://example.test/#',
    'https://*.example.test',
  ])('rejects %s without falling through to another address', (url) => {
    vi.stubEnv('BETTER_AUTH_URL', url);
    vi.stubEnv('AGENTBASE_WEB_URL', 'https://managed.example.test');
    expect(appOrigin()).toEqual({ origin: null, reason: 'invalid-url', source: 'BETTER_AUTH_URL' });
  });

  it('rejects readiness without an address even with database and secret configured', async () => {
    vi.stubEnv('DATABASE_URL', 'postgresql://localhost/project');
    vi.stubEnv('BETTER_AUTH_SECRET', 'test-secret');
    const response = GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ ready: false, reason: 'missing-url' });
  });
});
