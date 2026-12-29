import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import nextConfig, { SECURITY_HEADERS, securityHeadersFor } from '../next.config';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

/** WEB-025: every response carries the security headers, and no X-Powered-By. */
describe('security headers', () => {
  it('allows only AgentBase Studio by default, protects against sniffing, and drops the banner', async () => {
    const byKey = Object.fromEntries(securityHeadersFor().map((h) => [h.key, h.value]));
    expect(byKey['Content-Security-Policy']).toBe(
      "frame-ancestors https://agentbase-studio.917v.ai; base-uri 'self'; form-action 'self'; object-src 'none'",
    );
    expect(byKey['X-Frame-Options']).toBeUndefined();
    expect(byKey['X-Content-Type-Options']).toBe('nosniff');
    expect(nextConfig.poweredByHeader).toBe(false);
    expect(await nextConfig.headers!()).toEqual([{ source: '/:path*', headers: SECURITY_HEADERS }]);
  });

  it('adds one exact approved HTTPS preview parent alongside Studio', () => {
    const headers = Object.fromEntries(
      securityHeadersFor('https://raya-local.917v.dev').map((header) => [header.key, header.value]),
    );
    expect(headers['Content-Security-Policy']).toContain(
      'frame-ancestors https://agentbase-studio.917v.ai https://raya-local.917v.dev;',
    );
    expect(headers['X-Frame-Options']).toBeUndefined();
    expect(() => securityHeadersFor('http://raya-local.917v.dev')).toThrow('exact HTTPS origins');
    expect(() => securityHeadersFor('https://raya-local.917v.dev/computer')).toThrow(
      'exact HTTPS origins',
    );
    expect(() => securityHeadersFor('https://*.917v.dev')).toThrow('exact HTTPS origins');
  });

  it('adds every approved parent when the setting lists more than one, and refuses the whole list for one bad entry', () => {
    const policy = (value: string) =>
      securityHeadersFor(value).find((h) => h.key === 'Content-Security-Policy')!.value;
    expect(
      policy('https://raya.917v.ai, https://versa.917v.ai,https://raya.917v.ai').split(';')[0],
    ).toBe(
      'frame-ancestors https://agentbase-studio.917v.ai https://raya.917v.ai https://versa.917v.ai',
    );
    for (const bad of [
      'https://raya.917v.ai,http://versa.917v.ai',
      'https://raya.917v.ai,https://*.917v.ai',
      'https://raya.917v.ai,https://versa.917v.ai/room',
      'https://raya.917v.ai,',
      'https://raya.917v.ai https://versa.917v.ai',
      "https://a;script-src'none'",
    ])
      expect(() => securityHeadersFor(bad), bad).toThrow('exact HTTPS origins');
  });

  it('loads the sealed project environment while producing the web bundle', () => {
    const webPackage = JSON.parse(readFileSync(`${ROOT}apps/web/package.json`, 'utf8')) as {
      scripts: { build: string };
    };
    expect(webPackage.scripts.build).toBe('dotenv -e ../../.env -- next build --webpack');
  });
});

/** APP-029: the apps listen on this computer only, not on the network it is on. */
describe('local runs bind to 127.0.0.1', () => {
  it('pnpm poc starts both apps on 127.0.0.1, and the env defaults agree', async () => {
    const { appsFor, LOCAL_HOST } = await import('../../../scripts/poc.mjs');
    expect(LOCAL_HOST).toBe('127.0.0.1');
    const apps = appsFor({ agentsPort: 45000, webPort: 45001, localAgents: true });
    expect(apps.agents.env.MASTRA_HOST).toBe('127.0.0.1');
    expect(apps.web.env.HOSTNAME).toBe('127.0.0.1');
    const example = readFileSync(`${ROOT}.env.example`, 'utf8');
    expect(example).toMatch(/^MASTRA_HOST=127\.0\.0\.1$/m);
    expect(example).toMatch(/^WEB_HOST=127\.0\.0\.1$/m);
  });
});
