import type { ReactNode } from 'react';
import { connection } from 'next/server';
import { isLocalAgents } from './lib/a2a-client';
import { deploymentEnvironment } from './lib/deployment-environment';

const LABEL = { development: 'Development', staging: 'Staging' } as const;

/**
 * A notch at the top of every page that says which agents the web app talks to, like a mobile
 * app's debug ribbon:
 *
 * - **Local agents** (amber) whenever it calls the agents app on this computer
 *   (`PRECAST_LOCAL_AGENTS=1`), so nobody mistakes a local run for the hosted one.
 * - **[Development] / [Staging] AgentBase hosted agents** (accent) through AgentBase, but only
 *   in those environments (`PRECAST_ENV`). Production shows nothing.
 *
 * Read per request: both switches live in the environment, and a prerendered page would show
 * whatever they were at build time.
 */
export async function EnvironmentNotch() {
  await connection();
  if (isLocalAgents()) {
    return (
      <Notch
        tone="bg-warning text-on-warning"
        title="Chat goes to the agents running on this computer, not to AgentBase."
      >
        Local agents
      </Notch>
    );
  }
  const env = deploymentEnvironment();
  if (env === 'production') return null;
  return (
    <Notch
      tone="bg-accent text-on-accent"
      title={`Chat goes to the agents AgentBase hosts. Shown in ${env} only, never in production.`}
    >
      [{LABEL[env]}] AgentBase hosted agents
    </Notch>
  );
}

function Notch({ tone, title, children }: { tone: string; title: string; children: ReactNode }) {
  return (
    <div
      role="status"
      title={title}
      className={`${tone} shadow-low pointer-events-auto fixed top-0 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-b-lg px-3.5 pt-0.5 pb-1 text-xs font-semibold whitespace-nowrap select-none`}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {children}
    </div>
  );
}
