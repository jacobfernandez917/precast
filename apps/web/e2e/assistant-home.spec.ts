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

test('opens functional work tabs, validates addresses, and returns focus when closed', async ({
  page,
}) => {
  await signedIn(page);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto('/');
  const open = page.getByRole('button', { name: 'Open work area' });
  await open.click();
  const work = page.getByRole('complementary', { name: 'Work area' });
  await work.getByRole('button', { name: 'Budget estimate' }).click();
  await work.getByLabel('Quantity').fill('4');
  await work.getByLabel('Unit cost').fill('12.50');
  await expect(work.getByLabel('Estimated total')).toHaveText('Estimated total 50');
  await work.getByRole('tab', { name: 'Budget estimate' }).press('ArrowLeft');
  await expect(work.getByRole('tab', { name: 'Untitled' })).toBeFocused();
  await work.getByLabel('Address', { exact: true }).fill('javascript:alert(1)');
  await work.getByRole('button', { name: 'Open address' }).click();
  await expect(work.getByRole('alert')).toBeVisible();
  await work.getByLabel('Address', { exact: true }).fill('https://example.com/resources');
  await work.getByRole('button', { name: 'Open address' }).click();
  await expect(work.getByRole('link')).toHaveAttribute('href', 'https://example.com/resources');
  await work.getByRole('tab', { name: 'example.com' }).press('Delete');
  await expect(work.getByLabel('Estimated total')).toHaveText('Estimated total 50');
  await work.getByRole('tab', { name: 'Budget estimate' }).press('Delete');
  await expect(work).toBeHidden();
  await expect(open).toBeFocused();
  await expect(page.getByText(/connect apps|integrations/i)).toHaveCount(0);
});

test('adds text attachments and browser dictation to the draft before sending', async ({
  page,
}) => {
  await signedIn(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', {
      value: class {
        onresult?: (event: unknown) => void;
        onend?: () => void;
        start() {
          queueMicrotask(() => {
            this.onresult?.({ results: [[{ transcript: 'Summarize this.' }]] });
            this.onend?.();
          });
        }
        stop() {}
        abort() {}
      },
    });
  });
  await page.goto('/');
  const editor = page.getByRole('textbox', { name: 'Message', exact: true });
  await page.getByRole('button', { name: 'Dictate', exact: true }).click();
  await expect(editor).toHaveText('Summarize this.');
  await page.locator('input[type=file]').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('Launch on Friday.'),
  });
  await expect(editor).toContainText('Attachment: notes.md');
  await expect(editor).toContainText('Launch on Friday.');
  await page.locator('input[type=file]').setInputFiles({
    name: 'notes.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('Not plain text.'),
  });
  await expect(page.getByText('Choose a text or Markdown file up to 16 KB.')).toBeVisible();
  await expect(editor).not.toContainText('Not plain text.');
});

test('docks the work area alongside the composer on desktop', async ({ page }) => {
  await signedIn(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  const composer = page.getByRole('form', { name: 'Message composer' });
  await expect(composer).toBeVisible();
  const closed = await composer.boundingBox();
  await page.getByRole('button', { name: 'Open work area' }).click();
  const work = page.getByRole('complementary', { name: 'Work area' });
  await expect(work).toBeVisible();
  await expect(composer).toBeVisible();
  const opened = await composer.boundingBox();
  const panel = await work.boundingBox();
  expect(opened!.x + opened!.width).toBeLessThan(panel!.x);
  expect(opened!.x).toBeLessThan(closed!.x);
});
