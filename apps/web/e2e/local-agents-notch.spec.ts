import { expect, test } from '@playwright/test';

/**
 * E2E-024: while the web app calls the local agents app, every page carries the "Local agents"
 * notch at the top centre; through AgentBase there is none. The server Playwright starts inherits
 * this process's environment, so the expectation follows the same switch. Reusing a server
 * already running (`pnpm poc web`) needs the same switch here, e.g.
 * `PRECAST_LOCAL_AGENTS=1 pnpm test:e2e` against a local-mode preview.
 */
const local =
  process.env.PRECAST_LOCAL_AGENTS !== undefined && process.env.PRECAST_LOCAL_AGENTS !== ''
    ? process.env.PRECAST_LOCAL_AGENTS === '1'
    : process.env.ENABLE_AGENTBASE === '0';

test.describe(`local agents notch (${local ? 'local agents' : 'AgentBase'})`, () => {
  for (const path of ['/', '/sign-in', '/no-such-page']) {
    test(`${local ? 'shows' : 'hides'} it on ${path}`, async ({ page }) => {
      await page.goto(path);
      const notch = page.getByText('Local agents', { exact: true });
      if (!local) {
        await expect(notch).toHaveCount(0);
        return;
      }
      await expect(notch).toBeVisible();
      await expect(notch).toHaveAttribute('role', 'status');
      const box = await notch.boundingBox();
      const width = page.viewportSize()?.width ?? 0;
      expect(box?.y).toBe(0);
      expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - width / 2)).toBeLessThan(2);
    });
  }
});
