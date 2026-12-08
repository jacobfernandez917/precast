import { expect, test } from '@playwright/test';

/**
 * E2E-024: every page carries the notch for the agents the web app talks to, flush with the top
 * edge and centred: "Local agents" with the local agents app, "[Development] / [Staging]
 * AgentBase hosted agents" through AgentBase in those environments, and nothing in production.
 * The server Playwright starts inherits this process's environment, so the expectation follows
 * the same switches. Reusing a server already running (`pnpm poc web`) needs the same values
 * here, e.g. `PRECAST_LOCAL_AGENTS=1 pnpm test:e2e` against a local-mode preview.
 */
const local =
  process.env.PRECAST_LOCAL_AGENTS !== undefined && process.env.PRECAST_LOCAL_AGENTS !== ''
    ? process.env.PRECAST_LOCAL_AGENTS === '1'
    : process.env.ENABLE_AGENTBASE === '0';
const env = process.env.PRECAST_ENV?.trim().toLowerCase();
const expected = local
  ? 'Local agents'
  : env === 'development'
    ? '[Development] AgentBase hosted agents'
    : env === 'staging'
      ? '[Staging] AgentBase hosted agents'
      : null;

test.describe(`environment notch (${expected ?? 'none'})`, () => {
  for (const path of ['/', '/sign-in', '/no-such-page']) {
    test(`${expected ? 'shows' : 'hides'} it on ${path}`, async ({ page }) => {
      await page.goto(path);
      const notch = page.getByRole('status').filter({ hasText: /agents$/ });
      if (!expected) {
        await expect(notch).toHaveCount(0);
        return;
      }
      await expect(notch).toBeVisible();
      await expect(notch).toHaveText(expected);
      const box = await notch.boundingBox();
      const width = page.viewportSize()?.width ?? 0;
      expect(box?.y).toBe(0);
      expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - width / 2)).toBeLessThan(2);
    });
  }
});
