import { expect, test, type Page, type Route } from '@playwright/test';
import { signedIn } from './session';

const endpoint = '**/api/a2a/example-agent';
const draft = 'Please summarize these notes.';
const reply = { ok: true, text: 'Here is the summary.', a2ui: [], via: 'direct' };
const composer = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });
const send = (page: Page) => page.getByRole('button', { name: 'Send', exact: true });

test.beforeEach(async ({ page }) => {
  await signedIn(page);
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
});

test('blank drafts never send; a slow reply shows progress and allows only one submission', async ({
  page,
}) => {
  let calls = 0;
  let releaseResponse!: () => void;
  const waitForTest = new Promise<void>((resolve) => (releaseResponse = resolve));
  await page.route(endpoint, async (route) => {
    calls += 1;
    await waitForTest;
    await route.fulfill({ json: reply });
  });
  try {
    await expect(page.getByRole('heading', { name: 'What can I help you with?' })).toBeVisible();
    await expect(send(page)).toBeDisabled();
    await composer(page).fill('   ');
    await composer(page).press('Enter');
    expect(calls).toBe(0);
    await composer(page).fill(draft);
    await composer(page).press('Enter');
    await expect(page.getByRole('button', { name: /Working/ })).toBeDisabled();
    await composer(page).press('Enter');
    expect(calls).toBe(1);
  } finally {
    releaseResponse();
  }
  await expect(page.getByRole('log')).toContainText(reply.text);
  await expect(composer(page)).toHaveText('');
});

const faults: { name: string; fail: (route: Route) => Promise<void>; error: RegExp }[] = [
  {
    name: 'model outage',
    fail: (route) =>
      route.fulfill({
        status: 503,
        json: { ok: false, error: 'The model is temporarily unavailable.' },
      }),
    error: /temporarily unavailable/i,
  },
  {
    name: 'connection interrupted before a response',
    fail: (route) => route.abort('internetdisconnected'),
    error: /could not reach the server/i,
  },
  {
    name: 'stream ends without a final response',
    fail: (route) =>
      route.fulfill({
        contentType: 'text/event-stream',
        body: 'event: status\ndata: {"state":"working","elapsedSeconds":1}\n\n',
      }),
    error: /could not reach the server/i,
  },
  {
    name: 'malformed success response',
    fail: (route) => route.fulfill({ contentType: 'application/json', body: '{bad json' }),
    error: /answer this page cannot read/i,
  },
];

for (const fault of faults) {
  test(`preserves the draft and lets a user recover after ${fault.name}`, async ({ page }) => {
    let calls = 0;
    await page.route(endpoint, (route) => {
      calls += 1;
      return calls === 1 ? fault.fail(route) : route.fulfill({ json: reply });
    });
    await composer(page).fill(draft);
    await composer(page).press('Enter');
    await expect(page.getByRole('main').getByRole('alert')).toContainText(fault.error);
    await expect(composer(page)).toHaveText(draft);
    await expect(send(page)).toBeEnabled();
    expect(calls).toBe(1);
    await send(page).click();
    await expect(page.getByRole('log')).toContainText(reply.text);
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
    expect(calls).toBe(2);
  });
}

test('recovers after the browser goes offline without silently retrying a turn', async ({
  page,
  context,
}) => {
  await composer(page).fill(draft);
  await context.setOffline(true);
  try {
    await composer(page).press('Enter');
    await expect(page.getByRole('main').getByRole('alert')).toContainText(
      /could not reach the server/i,
    );
    await expect(composer(page)).toHaveText(draft);
  } finally {
    await context.setOffline(false);
  }
  const sent: unknown[] = [];
  await page.route(endpoint, (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ json: reply });
  });
  await send(page).click();
  await expect(page.getByRole('log')).toContainText(reply.text);
  expect(sent).toEqual([{ text: draft }]);
});

test('a request that never replies times out without losing the draft', async ({ page }) => {
  await page.clock.install();
  let releaseRequest!: () => void;
  const pending = new Promise<void>((resolve) => (releaseRequest = resolve));
  await page.route(endpoint, async (route) => {
    await pending;
    await route.abort().catch(() => undefined);
  });
  try {
    await composer(page).fill(draft);
    await composer(page).press('Enter');
    await expect(page.getByRole('button', { name: /Working/ })).toBeDisabled();
    await page.clock.fastForward(46_000);
    await expect(page.getByRole('main').getByRole('alert')).toContainText('No reply arrived.');
    await expect(composer(page)).toHaveText(draft);
    await expect(send(page)).toBeEnabled();
  } finally {
    releaseRequest();
  }
});
