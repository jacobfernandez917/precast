import { PROJECT_NAME } from '@precast/shared';
import { describe, expect, it } from 'vitest';
import { AppCheckError, checkPreviewApp, fillableRecord } from './app-check';

const URL_ = 'https://abcdefghijklmnopqrstuvwxyz.srv.us';

const expenses = {
  id: 'expenses',
  label: 'Expenses',
  singular: 'Expense',
  fields: [
    { id: 'title', label: 'Title', type: 'text', required: true, choices: [] },
    { id: 'amount', label: 'Amount', type: 'number', required: true, choices: [] },
    {
      id: 'category',
      label: 'Category',
      type: 'choice',
      required: true,
      choices: ['Food', 'Travel'],
    },
    { id: 'spent_on', label: 'Spent on', type: 'date', required: true, choices: [] },
    { id: 'note', label: 'Note', type: 'text', required: false, choices: [] },
  ],
} as const;
const linked = {
  id: 'receipts',
  label: 'Receipts',
  singular: 'Receipt',
  fields: [{ id: 'expense', label: 'Expense', type: 'reference', required: true, choices: [] }],
} as const;

/** A generated app in memory: Better Auth sign-up and the records route, as the template serves them. */
function fakeApp(
  break_: Partial<Record<'signUp' | 'create' | 'list' | 'delete' | 'echo', true>> = {},
) {
  const records = new Map<string, { collection: string; data: Record<string, unknown> }>();
  const accounts: string[] = [];
  const bodies: string[] = [];
  const fetch_ = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const body = init?.body ? String(init.body) : '';
    bodies.push(body);
    const headers = new Headers(init?.headers);
    const signedIn = headers.get('cookie') === '__Secure-better-auth.session_token=s1';
    if (url.pathname === '/api/auth/sign-up/email') {
      if (break_.signUp) return new Response('{"message":"nope"}', { status: 422 });
      accounts.push(JSON.parse(body).email);
      return new Response('{}', {
        status: 200,
        headers: {
          'set-cookie': '__Secure-better-auth.session_token=s1; Path=/; HttpOnly; Secure',
        },
      });
    }
    if (url.pathname !== '/api/project-records' || !signedIn)
      return new Response('{"error":"Sign in to use this app."}', { status: 401 });
    if (init?.method === 'POST') {
      if (headers.get('origin') !== URL_ || break_.create)
        return new Response('{"error":"Use this app to make changes."}', { status: 403 });
      const id = crypto.randomUUID();
      const parsed = JSON.parse(body);
      records.set(id, { collection: parsed.collection, data: parsed.data });
      return new Response(JSON.stringify({ id }), { status: 201 });
    }
    if (init?.method === 'GET') {
      if (break_.list) return new Response('{"records":[]}', { status: 200 });
      const rows = [...records.entries()]
        .filter(([, r]) => r.collection === url.searchParams.get('collection'))
        .map(([id, r]) => ({ id, data: break_.echo ? { ...r.data, title: 'changed' } : r.data }));
      return new Response(JSON.stringify({ records: rows }), { status: 200 });
    }
    if (init?.method === 'DELETE') {
      if (break_.delete) return new Response('{"error":"x"}', { status: 500 });
      const { id } = JSON.parse(body);
      return records.delete(id)
        ? new Response('{"ok":true}', { status: 200 })
        : new Response('{}', { status: 404 });
    }
    return new Response('{}', { status: 405 });
  };
  return { fetch: fetch_ as typeof fetch, records, accounts, bodies };
}

const code = async (work: Promise<unknown>) => {
  try {
    await work;
  } catch (error) {
    expect(error).toBeInstanceOf(AppCheckError);
    return (error as AppCheckError).code;
  }
  throw new Error('expected a refusal');
};

describe('T351-030..036 one feature happy path through the public link (option a)', () => {
  it('T351-030 signs up a throwaway account, creates one record, reads it back, and deletes the record', async () => {
    const app = fakeApp();
    const result = await checkPreviewApp(URL_, [expenses as never], { fetch: app.fetch });
    expect(result).toMatchObject({ state: 'passed', collection: 'Expenses' });
    expect(app.accounts).toHaveLength(1);
    const accountPattern = new RegExp(`^${PROJECT_NAME}-check-[a-f0-9]{12}@example\\.invalid$`);
    expect(app.accounts[0]).toMatch(accountPattern);
    expect(result.state === 'passed' && result.account).toBe(app.accounts[0]);
    expect(app.records.size).toBe(0);
  });

  it('T351-031 writes only the required fields, with values the collection allows', () => {
    const made = fillableRecord([expenses as never], 'Precast check x');
    expect(made?.data).toEqual({
      title: 'Precast check x',
      amount: 1,
      category: 'Food',
      spent_on: new Date().toISOString().slice(0, 10),
    });
  });

  it('T351-032 skips a collection it cannot fill and uses the next one', () => {
    expect(fillableRecord([linked as never, expenses as never], 'm')?.collection.id).toBe(
      'expenses',
    );
  });

  it('T351-033 says plainly when there is nothing to check, rather than passing', async () => {
    const app = fakeApp();
    expect(await checkPreviewApp(URL_, [], { fetch: app.fetch })).toEqual({
      state: 'not_applicable',
      reason: 'no_collections',
    });
    expect(await checkPreviewApp(URL_, [linked as never], { fetch: app.fetch })).toEqual({
      state: 'not_applicable',
      reason: 'no_fillable_collection',
    });
    expect(app.accounts).toHaveLength(0);
  });

  it('T351-034 a refused sign-up or create never passes', async () => {
    expect(
      await code(
        checkPreviewApp(URL_, [expenses as never], { fetch: fakeApp({ signUp: true }).fetch }),
      ),
    ).toBe('app_check_sign_up_failed');
    expect(
      await code(
        checkPreviewApp(URL_, [expenses as never], { fetch: fakeApp({ create: true }).fetch }),
      ),
    ).toBe('app_check_create_failed');
  });

  it('T351-035 a record that does not come back, or comes back changed, fails, and is still deleted', async () => {
    for (const broken of [{ list: true }, { echo: true }] as const) {
      const app = fakeApp(broken);
      expect(await code(checkPreviewApp(URL_, [expenses as never], { fetch: app.fetch }))).toBe(
        'app_check_read_back_failed',
      );
      expect(app.records.size).toBe(0);
    }
  });

  it('T351-036 a record the check could not delete fails the check', async () => {
    const app = fakeApp({ delete: true });
    expect(await code(checkPreviewApp(URL_, [expenses as never], { fetch: app.fetch }))).toBe(
      'app_check_cleanup_failed',
    );
  });
});
