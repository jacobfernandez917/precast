import { describe, expect, it, vi } from 'vitest';
import { AgentBaseComputerClient, argumentDigest } from './agentbase-computer';

vi.mock('./agentbase-model', () => ({ getAgentBaseToken: async () => 'test-token' }));
vi.mock('./request-context', () => ({ attachAgentBaseProof: () => undefined }));

describe('AgentBase Computer command binding', () => {
  it('keeps the real stdout failure when stderr only has a generic bootstrap error', async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      Response.json(
        String(url).endsWith('/actions')
          ? { action: { id: 'action' }, decision: { verdict: 'allow' } }
          : String(url).includes('/command?')
            ? {
                action: { state: 'FAILED' },
                command: { exitCode: 1 },
                output: {
                  content: String(url).includes('stream=stderr')
                    ? 'Bootstrap aborted'
                    : 'ERR_PNPM_ENOSPC: no space left on device',
                },
              }
            : {},
      ),
    );
    const client = new AgentBaseComputerClient(
      'scaffold-builder',
      'https://agentbase.test',
      fetcher,
    );
    await expect(
      client.runCommand(
        'run',
        'lease',
        1,
        {
          id: 'bootstrap',
          label: 'Bootstrap',
          executable: 'pnpm',
          argv: ['run', 'bootstrap'],
          cwd: 'Projects/test',
          timeoutMs: 1000,
        },
        'seed',
      ),
    ).rejects.toThrow(/no space left on device/);
  });
  it('matches AgentBase canonical argument hashing', () => {
    expect(argumentDigest({ b: 1, a: 2 })).toBe(argumentDigest({ a: 2, b: 1 }));
    expect(argumentDigest({ a: 2, omitted: undefined })).toBe(argumentDigest({ a: 2 }));
    expect(argumentDigest({ cwd: 'Projects/a' })).not.toBe(argumentDigest({ cwd: 'Projects/b' }));
  });

  it('binds the scaffold memory allowance to the proposed and executed command', async () => {
    const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url);
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      const body = path.endsWith('/actions')
        ? { action: { id: 'action-1' }, decision: { verdict: 'allow' } }
        : path.includes('/command?')
          ? { action: { state: 'SUCCEEDED' }, command: { exitCode: 0 }, output: { content: '' } }
          : {};
      return new Response(JSON.stringify(body));
    });
    const client = new AgentBaseComputerClient(
      'scaffold-builder',
      'https://agentbase.test',
      fetcher,
    );
    await client.runCommand(
      'run-1',
      'lease-1',
      2,
      {
        id: 'bootstrap',
        label: 'Bootstrap',
        executable: 'pnpm',
        argv: ['run', 'bootstrap'],
        cwd: 'Projects/example',
        timeoutMs: 1800000,
        memoryMiB: 3072,
      },
      'seed',
    );
    const execution = calls.find((call) => call.path.endsWith('/execute'))!.body
      .arguments as Record<string, unknown>;
    const proposal = calls.find((call) => call.path.endsWith('/actions'))!.body.target as Record<
      string,
      unknown
    >;
    expect(execution.memoryMiB).toBe(3072);
    expect(proposal.argumentDigest).toBe(argumentDigest(execution));
    expect(proposal.argumentDigest).not.toBe(argumentDigest({ ...execution, memoryMiB: 4096 }));
  });
  it('binds exact bounded PRD contents and refuses a path outside the new project input', async () => {
    const captured: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url);
      captured.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      return new Response(
        JSON.stringify(
          path.endsWith('/actions')
            ? { action: { id: 'input-action' }, decision: { verdict: 'allow' } }
            : { action: { state: 'SUCCEEDED' } },
        ),
      );
    });
    const client = new AgentBaseComputerClient(
      'scaffold-builder',
      'https://agentbase.test',
      fetcher,
    );
    await expect(
      client.writeProjectInput('run', 'lease', 2, 'Projects/../.env', 'secret', 'seed'),
    ).rejects.toThrow(/Invalid bounded/);
    expect(fetcher).not.toHaveBeenCalled();
    await client.writeProjectInput(
      'run',
      'lease',
      2,
      'Projects/action-desk/.precast/prd-build.json',
      '{"source":"exact"}',
      'seed',
    );
    const proposed = captured.find((c) => c.path.endsWith('/actions'))!.body.target as Record<
      string,
      unknown
    >;
    const executed = captured.find((c) => c.path.endsWith('/execute'))!.body.arguments as Record<
      string,
      unknown
    >;
    expect(executed).toEqual({
      path: 'Projects/action-desk/.precast/prd-build.json',
      content: '{"source":"exact"}',
      profile: 'developer',
    });
    expect(proposed.argumentDigest).toBe(argumentDigest(executed));
  });
});

describe('AGT-050 setup preflight Computer authority', () => {
  it('binds the fixed preflight, exact slug and alias to the existing run, lease, epoch and argument digest', async () => {
    const { projectSetupPreflightCommand } = await import('./project-setup-preflight');
    const captured: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url);
      captured.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      return Response.json(
        path.endsWith('/actions')
          ? { action: { id: 'preflight' }, decision: { verdict: 'allow' } }
          : path.includes('/command?')
            ? {
                action: { state: 'SUCCEEDED' },
                command: { exitCode: 0 },
                output: { content: path.includes('stdout') ? 'ready' : '' },
              }
            : {},
      );
    });
    const client = new AgentBaseComputerClient(
      'scaffold-builder',
      'https://agentbase.test',
      fetcher,
    );
    const command = projectSetupPreflightCommand('expense-tracker', 'existing-postgres-gemini');
    await client.runCommand('bound-run', 'bound-lease', 7, command, 'seed');
    expect(
      captured.every((c) =>
        c.path.startsWith('https://agentbase.test/computer-agent/runs/bound-run/'),
      ),
    ).toBe(true);
    const proposal = captured.find((c) => c.path.endsWith('/actions'))!.body;
    const commit = captured.find((c) => c.path.endsWith('/commit'))!.body;
    const execute = captured.find((c) => c.path.endsWith('/execute'))!.body;
    expect(proposal).toMatchObject({
      leaseId: 'bound-lease',
      controlEpoch: 7,
      operation: 'command_run',
      provenance: { authorityFrom: 'member' },
    });
    expect(commit).toMatchObject({ leaseId: 'bound-lease', controlEpoch: 7 });
    expect(execute.leaseId).toBe('bound-lease');
    expect(execute.arguments).toMatchObject({
      executable: 'node',
      cwd: 'Projects',
      argv: command.argv,
      secrets: command.secrets,
      profile: 'developer',
    });
    expect(proposal.target).toMatchObject({
      path: 'Projects',
      argumentDigest: argumentDigest(execute.arguments as Record<string, unknown>),
    });
  });

  it.each(['needs_person', 'deny'])(
    'does not commit, execute or auto-approve after %s',
    async (verdict) => {
      const { projectSetupPreflightCommand } = await import('./project-setup-preflight');
      const fetcher = vi.fn(async () =>
        Response.json({ action: { id: 'pending' }, decision: { verdict } }),
      );
      const client = new AgentBaseComputerClient(
        'scaffold-builder',
        'https://agentbase.test',
        fetcher,
      );
      await expect(
        client.runCommand(
          'run',
          'lease',
          1,
          projectSetupPreflightCommand('expense-tracker', 'hannibal-gemini'),
          'seed',
        ),
      ).rejects.toThrow(/approval|refused/);
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );
});

describe('AGT-057 the project folder claim and its conditional Trash', () => {
  const claim = 'c'.repeat(64);
  function client(execute: Record<string, unknown>) {
    const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url);
      sent.push({ path, body: init?.body ? JSON.parse(String(init.body)) : {} });
      if (path.endsWith('/actions'))
        return Response.json({ action: { id: 'a1' }, decision: { verdict: 'allow' } });
      if (path.endsWith('/execute')) return Response.json(execute);
      return Response.json({});
    });
    return {
      sent,
      client: new AgentBaseComputerClient('scaffold-builder', 'https://agentbase.test', fetcher),
    };
  }

  it('binds the claim to the proposed and executed folder and requires the Computer to confirm it', async () => {
    const ok = client({
      action: { state: 'SUCCEEDED' },
      output: { path: 'Projects/demo', claimed: true },
    });
    expect(
      await ok.client.claimProjectFolder('run', 'lease', 1, 'Projects/demo', claim, 'seed'),
    ).toBe('claimed');
    const args = { path: 'Projects/demo', directory: true, claim, profile: 'developer' };
    expect(ok.sent[0]!.body).toMatchObject({
      operation: 'file_create',
      target: { path: 'Projects/demo', argumentDigest: argumentDigest(args) },
    });
    expect(ok.sent.at(-1)!.body).toMatchObject({ arguments: args });
    // A Computer that dropped the claim would have made something else: not trusted.
    const unconfirmed = client({
      action: { state: 'SUCCEEDED' },
      output: { path: 'Projects/demo' },
    });
    await expect(
      unconfirmed.client.claimProjectFolder('run', 'lease', 1, 'Projects/demo', claim, 'seed'),
    ).rejects.toThrow(/did not confirm/);
    for (const [code, outcome] of [
      ['file_exists', 'exists'],
      ['claim_unsupported', 'unsupported'],
    ] as const) {
      const refused = client({ action: { state: 'FAILED', failureCode: code } });
      expect(
        await refused.client.claimProjectFolder('run', 'lease', 1, 'Projects/demo', claim, 'seed'),
      ).toBe(outcome);
    }
  });

  it('reports a Trash only the Computer confirmed for this claim, and otherwise why it kept the folder', async () => {
    const ok = client({
      action: { state: 'SUCCEEDED' },
      output: { path: 'Projects/demo', trashId: 'mpx1-abcdef012345', claimed: true },
    });
    expect(
      await ok.client.trashClaimedProject('run', 'lease', 1, 'Projects/demo', claim, 'seed'),
    ).toEqual({ trashed: true, trashId: 'mpx1-abcdef012345' });
    expect(ok.sent.at(-1)!.body).toMatchObject({
      arguments: { path: 'Projects/demo', claim, profile: 'developer' },
    });
    const changed = client({ action: { state: 'FAILED', failureCode: 'claim_changed' } });
    expect(
      await changed.client.trashClaimedProject('run', 'lease', 1, 'Projects/demo', claim, 'seed'),
    ).toEqual({ trashed: false, reason: 'claim_changed' });
    const unconfirmed = client({ action: { state: 'SUCCEEDED' }, output: { trashId: 'x' } });
    expect(
      await unconfirmed.client.trashClaimedProject(
        'run',
        'lease',
        1,
        'Projects/demo',
        claim,
        'seed',
      ),
    ).toEqual({ trashed: false, reason: 'unconfirmed' });
  });
});
