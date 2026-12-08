import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/server', () => ({ connection: async () => undefined }));

const { LocalAgentsNotch } = await import('../app/LocalAgentsNotch');

/**
 * WEB-050: the notch shows only while the web app calls the local agents app (the
 * `PRECAST_LOCAL_AGENTS=1` development switch, or its pre-v0.10.0 spelling
 * `ENABLE_AGENTBASE=0`). Through AgentBase it renders nothing at all, so a hosted app carries no
 * trace of it. It is coloured by theme roles only, so it holds in every APC theme and in dark mode.
 */
const KEYS = ['PRECAST_LOCAL_AGENTS', 'ENABLE_AGENTBASE'] as const;
let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

async function render(env: Partial<Record<(typeof KEYS)[number], string>>) {
  Object.assign(process.env, env);
  const node = await LocalAgentsNotch();
  return node === null ? null : renderToStaticMarkup(node);
}

describe('LocalAgentsNotch', () => {
  it.each([
    ['the switch is unset', {}],
    ['PRECAST_LOCAL_AGENTS=0', { PRECAST_LOCAL_AGENTS: '0' }],
    ['the legacy ENABLE_AGENTBASE=1', { ENABLE_AGENTBASE: '1' }],
    [
      'PRECAST_LOCAL_AGENTS=0 wins over ENABLE_AGENTBASE=0',
      { PRECAST_LOCAL_AGENTS: '0', ENABLE_AGENTBASE: '0' },
    ],
  ])('renders nothing when %s (AgentBase)', async (_, env) => {
    expect(await render(env)).toBeNull();
  });

  it.each([
    ['PRECAST_LOCAL_AGENTS=1', { PRECAST_LOCAL_AGENTS: '1' }],
    ['the legacy ENABLE_AGENTBASE=0', { ENABLE_AGENTBASE: '0' }],
  ])('shows "Local agents" when %s', async (_, env) => {
    const html = await render(env);
    expect(html).toContain('role="status"');
    expect(html).toContain('Local agents');
    expect(html).toContain('title="Chat goes to the agents running on this computer');
  });

  it('is coloured by theme roles, never a literal colour', async () => {
    const html = (await render({ PRECAST_LOCAL_AGENTS: '1' })) ?? '';
    expect(html).toContain('bg-warning');
    expect(html).toContain('text-on-warning');
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|\[(?:#|rgb|hsl)/i);
  });
});
