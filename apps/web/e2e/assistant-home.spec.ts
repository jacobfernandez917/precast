import { expect, test } from '@playwright/test';
import { signedIn } from './session';

test('fills a suggested prompt, saves it under a project, and resumes the A2A thread', async ({
  page,
}) => {
  await signedIn(page);
  const sent: unknown[] = [];
  await page.route('**/api/a2a/example-agent', (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({
      json: {
        ok: true,
        text: 'Make a short inventory.',
        a2ui: [],
        via: 'direct',
        conversationId: 'project-plan',
      },
    });
  });
  await page.goto('/');
  await expect(page.getByText('Hello, Tester')).toBeVisible();
  await page.getByRole('button', { name: 'Chats', exact: true }).click();
  await page.getByLabel('Project for this chat').fill('Planning');
  await page.getByRole('button', { name: 'Hide chats' }).click();
  await page.getByRole('button', { name: 'Make a plan' }).click();
  const editor = page.getByRole('textbox', { name: 'Message', exact: true });
  await expect(editor).toHaveText('Help me break a goal into a practical plan.');
  expect(sent).toHaveLength(0);
  await editor.press('Enter');
  await expect(page.getByRole('log')).toContainText('Make a short inventory.');
  await page.reload();
  await page.getByRole('button', { name: 'Chats', exact: true }).click();
  await page.getByLabel('Search chats').fill('no results expected');
  await expect(page.getByText('No matching chats.')).toBeVisible();
  await page.getByLabel('Search chats').fill('short inventory');
  await page
    .getByRole('region', { name: 'Planning' })
    .getByRole('button', { name: /practical plan/ })
    .click();
  await expect(page.getByRole('log')).toContainText('Make a short inventory.');
  await editor.fill('What next?');
  await editor.press('Enter');
  await expect
    .poll(() => sent)
    .toContainEqual({ text: 'What next?', conversationId: 'project-plan' });
  await page.getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(page.getByRole('log')).toBeHidden();
});

test('keeps the default composer focused on sending a message', async ({ page }) => {
  await signedIn(page);
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 820 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'What can I help you with?' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
    await expect(page.getByRole('button', { name: /dictate|attach|work area/i })).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: 'Work area' })).toHaveCount(0);
  }
});
