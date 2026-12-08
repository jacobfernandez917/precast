import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assertPostgresUrl, isPostgresUrl, projectSchema } from './database.js';
import { EnvSchema, resolveMastraDbUrl } from './env.js';

/**
 * SHR-006: properties of the database and env helpers, over generated input rather than a few
 * examples. A schema name is always a legal Postgres identifier, the Postgres check never throws
 * and agrees with the URL's protocol, and the env schema accepts exactly the Postgres URLs.
 */
const PURPOSES = ['agents', 'auth', 'app'] as const;
const hostname = fc.domain();
const postgresUrl = fc
  .record({
    scheme: fc.constantFrom('postgres', 'postgresql'),
    user: fc.stringMatching(/^[a-z][a-z0-9_]{0,15}$/),
    host: hostname,
    port: fc.integer({ min: 1, max: 65535 }),
    db: fc.stringMatching(/^[a-z][a-z0-9_]{0,15}$/),
  })
  .map(({ scheme, user, host, port, db }) => `${scheme}://${user}:pw@${host}:${port}/${db}`);
const otherUrl = fc
  .record({
    scheme: fc.constantFrom('mysql', 'sqlite', 'file', 'libsql', 'https', 'redis'),
    host: hostname,
  })
  .map(({ scheme, host }) => `${scheme}://${host}/db`);

describe('projectSchema', () => {
  it('is always a legal unquoted identifier within 63 bytes, ending in its purpose', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), fc.constantFrom(...PURPOSES), (name, purpose) => {
        const schema = projectSchema(purpose, name);
        expect(schema).toMatch(/^[a-z][a-z0-9_]*$/);
        expect(Buffer.byteLength(schema)).toBeLessThanOrEqual(63);
        expect(schema.endsWith(`_${purpose}`)).toBe(true);
      }),
    );
  });

  it('gives each purpose its own schema for the same project', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), (name) => {
        expect(new Set(PURPOSES.map((p) => projectSchema(p, name))).size).toBe(PURPOSES.length);
      }),
    );
  });
});

describe('isPostgresUrl', () => {
  it('never throws, whatever the input', () => {
    fc.assert(fc.property(fc.string(), (s) => typeof isPostgresUrl(s) === 'boolean'));
  });

  it('accepts Postgres URLs and rejects every other engine', () => {
    fc.assert(
      fc.property(postgresUrl, (url) => isPostgresUrl(url) && assertPostgresUrl(url) === url),
    );
    fc.assert(
      fc.property(otherUrl, (url) => {
        expect(isPostgresUrl(url)).toBe(false);
        expect(() => assertPostgresUrl(url)).toThrow();
      }),
    );
  });
});

describe('EnvSchema', () => {
  const base = { REDIS_URL: 'rediss://default:pw@redis.example.com:6379' };

  it('accepts any Postgres DATABASE_URL and falls back to it for agent memory', () => {
    fc.assert(
      fc.property(postgresUrl, (url) => {
        const parsed = EnvSchema.safeParse({ ...base, DATABASE_URL: url });
        expect(parsed.success).toBe(true);
        if (parsed.success) expect(resolveMastraDbUrl(parsed.data)).toBe(url);
      }),
    );
  });

  it('rejects any DATABASE_URL that is not Postgres', () => {
    fc.assert(
      fc.property(fc.oneof(otherUrl, fc.string()), (url) => {
        fc.pre(!isPostgresUrl(url));
        expect(EnvSchema.safeParse({ ...base, DATABASE_URL: url }).success).toBe(false);
      }),
    );
  });
});
