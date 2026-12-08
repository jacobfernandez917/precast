import { connection } from 'next/server';
import { isLocalAgents } from './lib/a2a-client';

/**
 * A notch at the top of every page while the web app talks to the agents app on this computer
 * (the `PRECAST_LOCAL_AGENTS=1` development switch), so nobody mistakes a local run for the
 * AgentBase-hosted one. Through AgentBase, the normal way to run, it renders nothing.
 *
 * Read per request: the switch lives in the environment, and a prerendered page would show
 * whatever it was at build time.
 */
export async function LocalAgentsNotch() {
  await connection();
  if (!isLocalAgents()) return null;
  return (
    <div
      role="status"
      title="Chat goes to the agents running on this computer, not to AgentBase."
      className="bg-warning text-on-warning shadow-low pointer-events-auto fixed top-0 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-b-lg px-3.5 pt-0.5 pb-1 text-xs font-semibold select-none"
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      Local agents
    </div>
  );
}
