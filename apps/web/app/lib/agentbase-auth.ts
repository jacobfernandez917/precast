import { log } from './logger';

/**
 * Mints (and caches) an AgentBase access token via the standard OAuth2
 * `client_credentials` grant — the same flow AgentBase's own "Generate token"
 * button in Studio uses under the hood, done here so a deployed server can do
 * it itself with no human in the loop.
 *
 * Setup (once, in AgentBase Studio): create a **developer Application**, then
 * copy its `clientId` / `clientSecret` / `tokenUrl` from the Application's
 * credentials panel (the secret is shown once) into `AGENTBASE_CLIENT_ID` /
 * `AGENTBASE_CLIENT_SECRET` / `AGENTBASE_TOKEN_URL`. Your Application must also
 * be **subscribed** to each agent's registry listing — even calling your own
 * imported agent goes through the same subscription check as an external
 * consumer.
 *
 * Tokens are RS256 JWTs with a short TTL (~30 min, set by the Application's
 * Keycloak client). This module never accepts a pasted/static token — it
 * mints its own and refreshes automatically before expiry.
 */

interface TokenResponse {
  access_token: string;
  expires_in: number;
  token_type?: string;
}

interface CachedToken {
  accessToken: string;
  /** Epoch ms after which the cached token is considered stale. */
  expiresAt: number;
}

// Refresh a bit early so a request never races the token's real expiry.
const REFRESH_SKEW_MS = 30_000;

let cached: CachedToken | null = null;

/**
 * Why a token could not be had: the variables are missing, the token endpoint could not be
 * reached (DNS, connection, TLS), or it answered with an error (wrong secret, unknown client).
 */
export type TokenFailureReason = 'unconfigured' | 'unreachable' | 'refused';

export type AccessTokenResult =
  { ok: true; accessToken: string } | { ok: false; error: string; reason: TokenFailureReason };

export async function getAgentBaseAccessToken(): Promise<AccessTokenResult> {
  const now = Date.now();
  if (cached && cached.expiresAt - REFRESH_SKEW_MS > now) {
    return { ok: true, accessToken: cached.accessToken };
  }

  const tokenUrl = process.env.AGENTBASE_TOKEN_URL ?? '';
  const clientId = process.env.AGENTBASE_CLIENT_ID ?? '';
  const clientSecret = process.env.AGENTBASE_CLIENT_SECRET ?? '';

  if (!tokenUrl || !clientId || !clientSecret) {
    return {
      ok: false,
      reason: 'unconfigured',
      error:
        'AgentBase is enabled but AGENTBASE_TOKEN_URL / AGENTBASE_CLIENT_ID / AGENTBASE_CLIENT_SECRET ' +
        'are not fully set. Create an Application in AgentBase Studio and copy its credentials, ' +
        'or set PRECAST_LOCAL_AGENTS=1 to call the local agents app directly (development only).',
    };
  }

  try {
    log.debug({ tokenUrl, clientId }, 'AgentBase → minting access token');
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      log.error({ status: res.status, body: body.slice(0, 300) }, 'AgentBase token mint failed');
      return {
        ok: false,
        reason: 'refused',
        error: `AgentBase token request failed (HTTP ${res.status}).`,
      };
    }

    const json = (await res.json()) as TokenResponse;
    cached = { accessToken: json.access_token, expiresAt: now + json.expires_in * 1000 };
    log.debug({ expiresInSec: json.expires_in }, 'AgentBase ← access token minted');
    return { ok: true, accessToken: cached.accessToken };
  } catch (err) {
    // Node's fetch says only "fetch failed"; the cause names the network error (ENOTFOUND,
    // ECONNREFUSED, a certificate code). The token URL's host is not a secret; its path and the
    // client credentials stay out of the log.
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    log.error(
      { err: (err as Error).message, cause: cause?.code ?? cause?.message, host: hostOf(tokenUrl) },
      'AgentBase token endpoint unreachable',
    );
    return {
      ok: false,
      reason: 'unreachable',
      error: `AgentBase token endpoint ${hostOf(tokenUrl)} could not be reached (${cause?.code ?? 'fetch failed'}).`,
    };
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '(invalid AGENTBASE_TOKEN_URL)';
  }
}

/** Test-only: clear the in-memory token cache between test cases. */
export function resetAgentBaseTokenCacheForTests(): void {
  cached = null;
}
