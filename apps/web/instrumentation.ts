/**
 * Runs once when the Next.js server starts. Prepares the sign-in tables in the
 * project's Postgres (app/lib/auth.ts); never blocks the app from serving.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { appOrigin } = await import('./app/lib/app-origin');
  const { log } = await import('./app/lib/logger');
  const address = appOrigin();
  if (address.origin === null)
    log.warn({ source: address.source, reason: address.reason }, 'Web app origin unavailable');
  else {
    log.info({ source: address.source }, 'Web app origin configured');
    if (address.conflicting)
      log.warn(
        { source: 'BETTER_AUTH_URL', overridden: 'AGENTBASE_WEB_URL' },
        'BETTER_AUTH_URL differs from AGENTBASE_WEB_URL and takes precedence',
      );
  }
  const { migrateAuthSchema } = await import('./app/lib/auth');
  await migrateAuthSchema();
}
