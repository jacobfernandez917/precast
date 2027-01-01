/**
 * Agent-only profile. Both editors use this trusted reader, never a module
 * supplied by an unreviewed checkout. No web app, dependency install or grant.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const definitionPath = 'agent.json';
export const layoutPath = 'agent.layout.json';
export const toolPath = 'tools/lookup.ts';
export const lockPath = 'precast.lock.json';
export const runtimePath = 'composer-profile.mjs';
export const paths = [definitionPath, layoutPath, toolPath, lockPath, runtimePath];
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function canonical(value) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
export const encode = (v) => JSON.stringify(v, null, 2) + '\n';
function check(ok, reason) {
  if (!ok) throw new Error(reason);
}
function exact(value, keys) {
  check(
    value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      canonical(Object.keys(value).sort()) === canonical([...keys].sort()),
    'Unsupported or missing fields. Open the exact revision in code.',
  );
}
function parse(text) {
  check(
    typeof text === 'string' && Buffer.byteLength(text) <= 131072 && !text.includes('\uFFFD'),
    'Missing or invalid profile file',
  );
  // Count member names before and after parsing so a duplicate cannot be silently dropped.
  const value = JSON.parse(text);
  const count = (s) => s.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length ?? 0;
  check(count(text) === count(JSON.stringify(value)), 'Duplicate JSON keys');
  return value;
}
function publicText(s, limit) {
  check(
    typeof s === 'string' &&
      s.length <= limit &&
      !/[\u0000-\u0008]|-----BEGIN|(?:password|secret|api[_-]?key|token)\s*[:=]|bearer\s|gh[pousr]_|sk-[\w-]{12,}|\$\{/i.test(
        s,
      ),
    'Unsafe text. Review the export and keep credentials in AgentBase.',
  );
}
const port = (id, direction) => ({
  id,
  direction,
  required: true,
  schema: { type: 'string', dialect: '2020-12' },
});
export const lookup = {
  id: 'lookup',
  kind: 'readonly',
  file: toolPath,
  purpose: 'Look up a public fixture value',
  ports: [port('key', 'input'), port('value', 'output')],
};
const wire = (id, from, to) => ({ id, from, to });
const peerWire = wire('ask-peer', 'agent.request', 'peer.input');
export const lookupWire = wire('read-value', 'agent.request', 'lookup.key');
export function initialize({
  agentId,
  peerId,
  prompt,
  description,
  model,
  maxSteps,
  templateCommit,
  templateVersion,
}) {
  const runtime = readFileSync(new URL(import.meta.url), 'utf8');
  const files = {
    [definitionPath]: encode({
      format: 1,
      agentId,
      prompt,
      description,
      model,
      mode: 'text',
      maxSteps,
      peer: { id: peerId, contract: 'text/v1' },
      tools: [],
      edges: [peerWire],
    }),
    [layoutPath]: encode({
      format: 1,
      positions: { agent: { x: 320, y: 100 }, peer: { x: 0, y: 240 } },
    }),
    [runtimePath]: runtime,
    [lockPath]: encode({
      profile: 'agent-only/v1',
      templateVersion,
      templateCommit,
      node: process.versions.node,
      runtimeSha256: digest(runtime),
      dependencies: {},
    }),
  };
  readProfile(files, { agentId, peerId, model, maxSteps, templateCommit, templateVersion });
  return files;
}

// A deliberately bounded TS data export. Neither editor evaluates user code.
export function lookupSource(entries) {
  return 'export const entries = ' + canonical(entries) + ' as const;\n';
}
export function readProfile(files, binding) {
  const lock = parse(files[lockPath]);
  const runtime = readFileSync(new URL(import.meta.url), 'utf8');
  check(
    files[runtimePath] === runtime &&
      /^[a-f0-9]{40}$/.test(binding.templateCommit) &&
      /^\d+\.\d+\.\d+/.test(binding.templateVersion) &&
      canonical(lock) ===
        canonical({
          profile: 'agent-only/v1',
          templateVersion: binding.templateVersion,
          templateCommit: binding.templateCommit,
          node: process.versions.node,
          runtimeSha256: digest(runtime),
          dependencies: {},
        }),
    'Pinned template, Node version or runtime changed',
  );
  const def = parse(files[definitionPath]);
  exact(def, [
    'format',
    'agentId',
    'prompt',
    'description',
    'model',
    'mode',
    'maxSteps',
    'peer',
    'tools',
    'edges',
  ]);
  check(
    def.format === 1 &&
      def.mode === 'text' &&
      def.agentId === binding.agentId &&
      def.model === binding.model &&
      def.maxSteps === binding.maxSteps &&
      Number.isInteger(def.maxSteps) &&
      def.maxSteps >= 1 &&
      def.maxSteps <= 100 &&
      !!binding.agentId &&
      !!binding.model &&
      !!binding.peerId &&
      binding.agentId !== binding.peerId &&
      canonical(def.peer) === canonical({ id: binding.peerId, contract: 'text/v1' }),
    'Unsupported identity, mode, model, budget or peer contract',
  );
  publicText(def.prompt, 32768);
  publicText(def.description, 1024);
  check(
    def.prompt.trim() && def.prompt.trim() !== def.description.trim(),
    'Invalid instructions or description',
  );
  check(
    Array.isArray(def.tools) &&
      (def.tools.length === 0 || canonical(def.tools) === canonical([lookup])),
    'Unsupported code-owned tool or ports',
  );
  let entries;
  if (def.tools.length) {
    const raw = files[toolPath];
    check(
      typeof raw === 'string' &&
        raw.startsWith('export const entries = ') &&
        raw.endsWith(' as const;\n'),
      'Missing or unsupported lookup module',
    );
    entries = parse(raw.slice('export const entries = '.length, -' as const;\n'.length));
    check(
      entries &&
        typeof entries === 'object' &&
        !Array.isArray(entries) &&
        Object.keys(entries).length > 0 &&
        Object.keys(entries).length <= 100,
      'Invalid lookup table',
    );
    for (const [k, v] of Object.entries(entries)) {
      publicText(k, 80);
      publicText(v, 512);
    }
  }
  check(
    Array.isArray(def.edges) &&
      def.edges.filter((e) => e?.id === peerWire.id).length === 1 &&
      def.edges.length <= 2 &&
      (def.edges.length === 1 || !!entries) &&
      def.edges.every((e) => [peerWire, lookupWire].some((w) => canonical(w) === canonical(e))),
    'Unknown, duplicate or disconnected endpoint',
  );
  const layout = parse(files[layoutPath]);
  exact(layout, ['format', 'positions']);
  check(
    layout.format === 1 &&
      layout.positions &&
      !Array.isArray(layout.positions) &&
      typeof layout.positions === 'object',
    'Unsupported layout',
  );
  for (const [key, pos] of Object.entries(layout.positions)) {
    exact(pos, ['x', 'y']);
    check(
      ['agent', 'peer', 'lookup'].includes(key) &&
        [pos.x, pos.y].every((n) => Number.isFinite(n) && Math.abs(n) < 100000),
      'Invalid position',
    );
  }
  return { def, layout, entries };
}

// The host supplies current access, trace and billing context per call.
// The profile cannot create a peer or issue a credential.
export async function execute(profile, text, host) {
  const { def, entries } = profile;
  check(
    typeof text === 'string' && text.length > 0 && def.edges.length <= def.maxSteps,
    'Invalid input or step budget exhausted',
  );
  const results = [];
  for (const edge of def.edges) {
    if (edge.id === lookupWire.id) {
      check(entries && Object.hasOwn(entries, text), 'Lookup missing');
      results.push(entries[text]);
    } else {
      const result = await host.ask(def.peer, text);
      check(typeof result === 'string' && result.trim(), 'Invalid peer response');
      results.push(result);
    }
  }
  return results.join('\n');
}
