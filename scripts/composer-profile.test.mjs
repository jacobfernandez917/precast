import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  initialize,
  readProfile,
  lookup,
  lookupWire,
  lookupSource,
  execute,
  encode,
} from './composer-profile.mjs';
import { visualChanges, checkGithubIdentity } from './composer-handoff.mjs';

const binding = {
  templateCommit: 'a'.repeat(40),
  templateVersion: '0.16.0',
  agentId: 'agent',
  model: 'text',
  maxSteps: 3,
  peerId: 'peer',
};
const seed = () => initialize({ ...binding, prompt: 'Help', description: 'Desk' });
function wired() {
  const files = seed();
  const def = JSON.parse(files['agent.json']);
  def.tools = [lookup];
  def.edges.push(lookupWire);
  return {
    ...files,
    'agent.json': encode(def),
    'tools/lookup.ts': lookupSource({ hello: 'world' }),
  };
}

test('profile is deterministic, versioned and agent-only', () => {
  const files = seed();
  assert.deepEqual(seed(), files);
  assert.equal(Object.keys(files).length, 4);
  assert.throws(() => readProfile(files, { ...binding, templateVersion: '2.0.0' }));
  assert.throws(() => readProfile({ ...files, 'composer-profile.mjs': 'changed' }, binding));
  assert.throws(() =>
    readProfile(
      { ...files, 'agent.json': files['agent.json'].replace('{', '{"format":1,') },
      binding,
    ),
  );
  assert.throws(() => readProfile({ ...wired(), 'tools/lookup.ts': 'export default 42' }, binding));
});
test('visual edits preserve registration and code and ignore JSON property order', () => {
  const files = wired();
  const view = readProfile(files, binding);
  view.def = Object.fromEntries(Object.entries(view.def).reverse());
  assert.deepEqual(visualChanges(files, binding, view), {});
  view.layout.positions.peer.x = 40;
  assert.deepEqual(Object.keys(visualChanges(files, binding, view)), ['agent.layout.json']);
  view.def.edges = [view.def.edges[0]];
  assert.deepEqual(Object.keys(visualChanges(files, binding, view)), [
    'agent.json',
    'agent.layout.json',
  ]);
  view.def.tools = [];
  assert.throws(() => visualChanges(files, binding, view), /registration/);
});
test('unknown semantics, units, ports, missing values, grants and credentials fail closed', () => {
  for (const patch of [
    { format: 2 },
    { grants: ['admin'] },
    { description: null },
    { prompt: 'Bearer fixture' },
    { tools: [{ ...lookup, units: 'kg' }] },
    { edges: [lookupWire] },
    { maxSteps: 10 },
    { tools: [{ ...lookup, ports: [] }] },
  ]) {
    const files = wired();
    const view = readProfile(files, binding);
    Object.assign(view.def, patch);
    assert.throws(() => visualChanges(files, binding, view));
  }
});
test('execution preserves order, checks the budget and propagates peer refusal', async () => {
  const view = readProfile(wired(), binding);
  const host = { ask: async () => 'partner' };
  assert.equal(await execute(view, 'hello', host), 'partner\nworld');
  view.def.edges.reverse();
  assert.equal(await execute(view, 'hello', host), 'world\npartner');
  await assert.rejects(
    execute(view, 'hello', {
      ask: async () => {
        throw Error('revoked');
      },
    }),
    /revoked/,
  );
  await assert.rejects(execute(view, 'hello', { ask: async () => ({}) }), /Invalid peer/);
  view.def.maxSteps = 1;
  await assert.rejects(execute(view, 'hello', host), /budget/);
});

test('GitHub handoff binds a single private non-default destination by numeric identity', () => {
  const remote = 'https://github.com/example/fixture.git';
  const b = { remote, branch: 'editor', repositoryId: '42', fullName: 'example/fixture' };
  const repo = { id: 42, private: true, full_name: b.fullName, default_branch: 'main' };
  checkGithubIdentity(b, repo, remote, remote);
  for (const patch of [
    { id: 43 },
    { private: false },
    { full_name: 'other/fixture' },
    { default_branch: 'editor' },
  ]) {
    assert.throws(() => checkGithubIdentity(b, { ...repo, ...patch }, remote, remote));
  }
  assert.throws(() => checkGithubIdentity(b, repo, remote, remote + '\nother'));
  assert.throws(() => checkGithubIdentity(b, repo, 'other', remote));
});
