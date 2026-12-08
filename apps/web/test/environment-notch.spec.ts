import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/server', () => ({ connection: async () => undefined }));

const { EnvironmentNotch } = await import('../app/EnvironmentNotch');

/**
 * WEB-050: the notch says which agents the web app talks to. With the local agents
 * (`PRECAST_LOCAL_AGENTS=1`, or the pre-v0.10.0 `ENABLE_AGENTBASE=0`) it always shows
 * "Local agents". Through AgentBase it shows "[Development] / [Staging] AgentBase hosted agents"
 * only when `PRECAST_ENV` names one of those, and nothing in production, when unset, or for an
 * unrecognised value. It is coloured by theme roles only, so it holds in every APC theme and in
 * dark mode.
 */
const KEYS = ['PRECAST_LOCAL_AGENTS', 'ENABLE_AGENTBASE', 'PRECAST_ENV'] as const;
type Env = Partial<Record<(typeof KEYS)[number], string>>;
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

async function render(env: Env) {
  Object.assign(process.env, env);
  const node = await EnvironmentNotch();
  return node === null ? null : renderToStaticMarkup(node);
}

const LITERAL_COLOUR = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|oklch\(|\[(?:#|rgb|hsl)/i;

describe('EnvironmentNotch: local agents', () => {
  it.each<[string, Env]>([
    ['PRECAST_LOCAL_AGENTS=1', { PRECAST_LOCAL_AGENTS: '1' }],
    ['the legacy ENABLE_AGENTBASE=0', { ENABLE_AGENTBASE: '0' }],
    [
      'PRECAST_LOCAL_AGENTS=1 in production',
      { PRECAST_LOCAL_AGENTS: '1', PRECAST_ENV: 'production' },
    ],
  ])('shows "Local agents" when %s', async (_, env) => {
    const html = await render(env);
    expect(html).toContain('role="status"');
    expect(html).toContain('Local agents');
    expect(html).not.toContain('AgentBase hosted agents');
    expect(html).toContain('title="Chat goes to the agents running on this computer');
    expect(html).toContain('bg-warning');
    expect(html).toContain('text-on-warning');
    expect(html).not.toMatch(LITERAL_COLOUR);
  });
});

describe('EnvironmentNotch: AgentBase', () => {
  it.each<[string, Env, string]>([
    ['development', { PRECAST_ENV: 'development' }, '[Development] AgentBase hosted agents'],
    ['staging', { PRECAST_ENV: 'staging' }, '[Staging] AgentBase hosted agents'],
    [
      'Staging, in any case and with spaces',
      { PRECAST_ENV: ' Staging ' },
      '[Staging] AgentBase hosted agents',
    ],
    [
      'development with PRECAST_LOCAL_AGENTS=0',
      { PRECAST_ENV: 'development', PRECAST_LOCAL_AGENTS: '0', ENABLE_AGENTBASE: '0' },
      '[Development] AgentBase hosted agents',
    ],
  ])('shows the AgentBase notch in %s', async (_, env, text) => {
    const html = (await render(env)) ?? '';
    expect(html).toContain('role="status"');
    expect(html).toContain(text);
    expect(html).toContain('never in production');
    expect(html).toContain('bg-accent');
    expect(html).toContain('text-on-accent');
    expect(html).not.toMatch(LITERAL_COLOUR);
  });

  it.each<[string, Env]>([
    ['PRECAST_ENV=production', { PRECAST_ENV: 'production' }],
    ['PRECAST_ENV is unset', {}],
    ['PRECAST_ENV is empty', { PRECAST_ENV: '' }],
    ['PRECAST_ENV is unrecognised', { PRECAST_ENV: 'qa' }],
    ['the legacy ENABLE_AGENTBASE=1', { ENABLE_AGENTBASE: '1' }],
  ])('renders nothing when %s', async (_, env) => {
    expect(await render(env)).toBeNull();
  });
});
