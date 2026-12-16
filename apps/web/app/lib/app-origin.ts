type OriginSource = 'BETTER_AUTH_URL' | 'AGENTBASE_WEB_URL' | 'development';
type AppOrigin =
  | { origin: string; source: OriginSource; conflicting: boolean }
  | { origin: null; reason: 'missing-url' | 'invalid-url'; source?: OriginSource };

function parseOrigin(value: string, production: boolean): string | null {
  // Reject paths, credentials and delimiters before URL can normalize them away.
  if (!/^https?:\/\/[^\s/?#@\\%*]+\/?$/i.test(value)) return null;
  try {
    const url = new URL(value);
    if (
      production &&
      url.protocol !== 'https:' &&
      url.hostname !== 'localhost' &&
      !url.hostname.endsWith('.localhost')
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Resolve only operator- or platform-provided configuration, without request headers. */
export function appOrigin(): AppOrigin {
  const explicit = process.env.BETTER_AUTH_URL?.trim() || undefined;
  const hosted = process.env.AGENTBASE_WEB_URL?.trim() || undefined;
  const development = process.env.NODE_ENV === 'development';
  const production = process.env.NODE_ENV === 'production';
  const source = explicit
    ? 'BETTER_AUTH_URL'
    : hosted
      ? 'AGENTBASE_WEB_URL'
      : development
        ? 'development'
        : undefined;
  if (!source) return { origin: null, reason: 'missing-url' };

  const configured = explicit ?? hosted ?? `http://localhost:${process.env.WEB_PORT || '45001'}`;
  const origin = parseOrigin(configured, production);
  if (!origin) return { origin: null, reason: 'invalid-url', source };
  return {
    origin,
    source,
    conflicting: Boolean(explicit && hosted && parseOrigin(hosted, production) !== origin),
  };
}
