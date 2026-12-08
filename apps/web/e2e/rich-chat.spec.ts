import { expect, test, type Page, type Route } from '@playwright/test';
import { signedIn } from './session';

const markdownReply = `# Release notes

- **Fast** startup
- [Open the docs](https://example.com/docs)

| State | Result |
| --- | --- |
| Build | Ready |

<script>window.markdownExecuted = true</script>

[Unsafe link](javascript:alert('no'))`;

function reply(text: string) {
  return {
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true,
      text,
      a2ui: [],
      via: 'direct',
      conversationId: 'rich-chat-1',
    }),
  };
}

async function stubAgent(page: Page, answer = markdownReply) {
  const posts: Array<Record<string, unknown>> = [];
  await page.route('**/api/a2a/example-agent', (route: Route) => {
    posts.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill(reply(answer));
  });
  return posts;
}

test.describe('rich chat baseline', () => {
  test.beforeEach(async ({ page }) => {
    await signedIn(page);
  });

  // E2E-021: the composer is a real Tiptap surface and sends its structure as
  // Markdown text through the existing A2A contract; editor HTML never crosses it.
  test('formats a message in Tiptap and sends Markdown text', async ({ page }) => {
    const posts = await stubAgent(page);
    await page.goto('/');

    const editor = page.getByRole('textbox', { name: 'Message' });
    const send = page.getByRole('button', { name: 'Send' });
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    await expect(send).toBeDisabled();

    await editor.fill('Important');
    await editor.selectText();
    const bold = page.getByRole('button', { name: 'Bold', exact: true });
    await bold.click();
    await expect(bold).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.precast-composer strong')).toHaveText('Important');

    await send.click();
    await expect(page.getByRole('heading', { name: 'Release notes', level: 3 })).toBeVisible();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ text: '**Important**' });
    expect(String(posts[0]?.text)).not.toContain('<strong>');

    await expect(editor).toBeEmpty();
    await expect(editor).toHaveAttribute('placeholder', 'Type a message for the agent...');
    await expect(send).toBeDisabled();
  });

  // E2E-022: Enter sends and Shift+Enter remains a deliberate line break.
  test('keeps multiline keyboard behavior predictable', async ({ page }) => {
    const posts = await stubAgent(page, 'Received.');
    await page.goto('/');

    const editor = page.getByRole('textbox', { name: 'Message' });
    await editor.fill('First line');
    await editor.press('Shift+Enter');
    await editor.pressSequentially('Second line');
    expect(posts).toHaveLength(0);

    await editor.press('Enter');
    await expect(page.getByText('Received.')).toBeVisible();
    expect(posts[0]).toMatchObject({ text: 'First line  \nSecond line' });
  });

  // E2E-023: agent Markdown is semantic and unsafe destinations/raw HTML are
  // inert. This covers the same renderer used for completed and streaming text.
  test('renders GFM safely with semantic links, lists, and tables', async ({ page }) => {
    await stubAgent(page);
    await page.goto('/');
    const editor = page.getByRole('textbox', { name: 'Message' });
    await editor.fill('Show the release notes');
    await editor.press('Enter');

    await expect(page.getByRole('heading', { name: 'Release notes', level: 3 })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Fast startup' })).toBeVisible();
    await expect(page.getByRole('table')).toContainText('Build');
    await expect(page.getByRole('table')).toContainText('Ready');

    const link = page.getByRole('link', { name: 'Open the docs' });
    await expect(link).toHaveAttribute('href', 'https://example.com/docs');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);

    const conversation = page.getByRole('log', { name: 'Conversation' });
    await expect(conversation.locator('script')).toHaveCount(0);
    await expect(conversation.locator('a[href^="javascript:"]')).toHaveCount(0);
    expect(await page.evaluate(() => 'markdownExecuted' in window)).toBe(false);
  });
});
