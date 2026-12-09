import { randomBytes } from 'node:crypto';
import type { PrdBlueprint } from '@precast/shared';

type Collection = PrdBlueprint['collections'][number];

export class AppCheckError extends Error {
  constructor(
    readonly code:
      | 'app_check_sign_up_failed'
      | 'app_check_create_failed'
      | 'app_check_read_back_failed'
      | 'app_check_cleanup_failed',
  ) {
    super(code);
  }
}

export type AppCheckResult =
  | { state: 'passed'; collection: string; account: string }
  | { state: 'not_applicable'; reason: 'no_collections' | 'no_fillable_collection' };

/** A synthetic value for one field, or undefined when the check cannot make one up (a reference). */
function syntheticValue(field: Collection['fields'][number], marker: string): unknown {
  switch (field.type) {
    case 'number':
      return 1;
    case 'boolean':
      return true;
    case 'choice':
      return field.choices[0];
    case 'date':
      return new Date().toISOString().slice(0, 10);
    case 'reference':
      return undefined;
    default:
      return marker;
  }
}

/** The first collection whose required fields the check can fill, with the record it would write. */
export function fillableRecord(
  collections: Collection[],
  marker: string,
): { collection: Collection; data: Record<string, unknown> } | null {
  for (const collection of collections) {
    const data: Record<string, unknown> = {};
    let fillable = true;
    for (const field of collection.fields.filter((f) => f.required)) {
      const value = syntheticValue(field, marker);
      if (value === undefined) {
        fillable = false;
        break;
      }
      data[field.id] = value;
    }
    if (fillable) return { collection, data };
  }
  return null;
}

function cookiesFrom(response: Response): string {
  const all =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') ?? ''];
  return all
    .map((c) => c.split(';')[0]?.trim())
    .filter((c): c is string => !!c && c.includes('='))
    .join('; ');
}

/**
 * T-351 (option a, Jacob 2026-12-10): one feature-specific happy path through the public link.
 * Sign up a throwaway account (`precast-check-…@example.invalid`, which stays), create one record
 * in the first collection the check can fill, read it back in a separate request, then delete the
 * record. Any failure stops the handover: an unrun or failed check is never a pass.
 */
export async function checkPreviewApp(
  url: string,
  collections: Collection[],
  { fetch: send = fetch }: { fetch?: typeof fetch } = {},
): Promise<AppCheckResult> {
  if (!collections.length) return { state: 'not_applicable', reason: 'no_collections' };
  const tag = randomBytes(6).toString('hex');
  const marker = `Precast check ${tag}`;
  const target = fillableRecord(collections, marker);
  if (!target) return { state: 'not_applicable', reason: 'no_fillable_collection' };

  const account = `precast-check-${tag}@example.invalid`;
  const json = { 'content-type': 'application/json', accept: 'application/json', origin: url };
  const call = (path: string, init: RequestInit) =>
    send(`${url}${path}`, { redirect: 'error', signal: AbortSignal.timeout(15_000), ...init });

  let cookie: string;
  try {
    const signUp = await call('/api/auth/sign-up/email', {
      method: 'POST',
      headers: json,
      body: JSON.stringify({
        email: account,
        password: `${randomBytes(18).toString('base64url')}Aa1!`,
        name: 'Precast check',
      }),
    });
    cookie = cookiesFrom(signUp);
    if (!signUp.ok || !cookie) throw new Error('sign-up');
  } catch {
    throw new AppCheckError('app_check_sign_up_failed');
  }

  let id: string;
  try {
    const created = await call('/api/project-records', {
      method: 'POST',
      headers: { ...json, cookie },
      body: JSON.stringify({ collection: target.collection.id, data: target.data }),
    });
    const body = (await created.json()) as { id?: unknown };
    if (created.status !== 201 || typeof body.id !== 'string') throw new Error('create');
    id = body.id;
  } catch {
    throw new AppCheckError('app_check_create_failed');
  }

  let readBack: boolean;
  try {
    const listed = await call(
      `/api/project-records?collection=${encodeURIComponent(target.collection.id)}`,
      { method: 'GET', headers: { accept: 'application/json', cookie } },
    );
    const body = (await listed.json()) as { records?: Array<{ id?: unknown; data?: unknown }> };
    const record = listed.ok ? body.records?.find((r) => r.id === id) : undefined;
    readBack =
      !!record &&
      Object.entries(target.data).every(
        ([key, value]) => (record.data as Record<string, unknown> | undefined)?.[key] === value,
      );
  } catch {
    readBack = false;
  }

  let cleaned: boolean;
  try {
    const removed = await call('/api/project-records', {
      method: 'DELETE',
      headers: { ...json, cookie },
      body: JSON.stringify({ collection: target.collection.id, id }),
    });
    cleaned = removed.ok;
  } catch {
    cleaned = false;
  }

  if (!readBack) throw new AppCheckError('app_check_read_back_failed');
  if (!cleaned) throw new AppCheckError('app_check_cleanup_failed');
  return { state: 'passed', collection: target.collection.label, account };
}
