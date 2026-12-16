/**
 * Shared types.
 *
 * Add project-wide types here. This is initially empty — extend as needed.
 */

// ── Generic API Types ──────────────────────────────────────────────────────

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface PaginatedResponse<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface HealthStatus {
  status: 'ok' | 'degraded' | 'down';
  version: string;
  uptime: number;
  timestamp: string;
  services: Record<string, 'up' | 'down'>;
  /**
   * Whether people can sign in (the web app requires it before chat). A reason
   * code only: the detail stays in the server log.
   */
  signIn?:
    | 'ready'
    | 'missing-secret'
    | 'missing-database'
    | 'missing-url'
    | 'invalid-url'
    | 'database-error'
    | 'starting';
  /**
   * The random id `start-project-preview.mjs` gave this start of a public preview. The builder
   * reads it back through the public link to prove the link reaches this app (T-351).
   */
  preview?: string;
}
