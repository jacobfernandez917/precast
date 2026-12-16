import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { signedOut } from './session';

test('opens public docs from the app and finds a guide without signing in', async ({ page }) => {
  await signedOut(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Documentation' }).click();
  await expect(page).toHaveURL(/\/docs\/?$/);
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
  await page
    .getByRole('complementary')
    .getByRole('button', { name: /^Search/ })
    .click();
  const search = page.getByRole('dialog').getByRole('combobox');
  await search.fill('conversation');
  await page
    .getByRole('option', { name: /using the chat/i })
    .first()
    .click();
  await expect(page).toHaveURL(/\/docs\/using-chat/);
  await expect(page.getByRole('heading', { name: 'Send a message' })).toBeVisible();
});

test('public docs fit a phone and meet automated accessibility checks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/docs');
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(result.violations).toEqual([]);
});

test('unknown docs return 404 and app framing rules apply to docs', async ({ request }) => {
  const page = await request.get('/docs');
  expect(page.ok()).toBe(true);
  expect(page.headers()['content-security-policy']).toContain('frame-ancestors');
  expect(page.headers()['x-content-type-options']).toBe('nosniff');
  expect((await request.get('/docs/not-a-published-page')).status()).toBe(404);
  expect((await request.get('/docs/PRD')).status()).toBe(404);
});
