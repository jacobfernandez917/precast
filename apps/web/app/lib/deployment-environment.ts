import { z } from 'zod';

const DeploymentEnvironment = z.enum(['development', 'staging', 'production']);
export type DeploymentEnvironment = z.infer<typeof DeploymentEnvironment>;

/**
 * Which deployment this web app is, from `PRECAST_ENV`. Unset or unrecognised counts as
 * production, so nothing meant for development or staging can show in a real deployment by
 * accident. `NODE_ENV` cannot answer this: every built app, staging included, runs as production.
 */
export function deploymentEnvironment(): DeploymentEnvironment {
  const parsed = DeploymentEnvironment.safeParse(process.env.PRECAST_ENV?.trim().toLowerCase());
  return parsed.success ? parsed.data : 'production';
}
