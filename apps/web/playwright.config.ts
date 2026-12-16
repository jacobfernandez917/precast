import { existsSync } from 'node:fs';
import { chromium, defineConfig, devices } from '@playwright/test';

if (!process.argv.includes('--list') && !existsSync(chromium.executablePath())) {
  throw new Error('Playwright Chromium is missing. Run pnpm -F @precast/web test:e2e:install.');
}

const PORT = Number(process.env.E2E_PORT ?? 45001);
const HOST = process.env.E2E_HOST ?? 'localhost';
// Better Auth compares the browser's Origin with BETTER_AUTH_URL. A preview
// configured for localhost must be tested at localhost, including its port.
const baseURL = process.env.PRD_E2E_BASE_URL ?? `http://${HOST}:${PORT}`;

// Autonomous UI tests: Playwright builds and boots the Next dev server itself,
// so `pnpm test:e2e` needs no manually-started app. CI reuses an already-running
// server if one is present.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  ...(process.env.PRD_E2E_BASE_URL
    ? {}
    : {
        webServer: {
          // `next dev` boots the full app (SSR + route handlers) with no pre-build,
          // so `pnpm test:e2e` is self-contained.
          command: `next dev -p ${PORT} -H ${HOST}`,
          url: baseURL,
          timeout: 120_000,
          reuseExistingServer: !process.env.CI,
        },
      }),
});
