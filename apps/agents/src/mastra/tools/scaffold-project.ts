import { createHash } from 'node:crypto';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { prdBlueprintSchema } from '@precast/shared';
import {
  AgentBaseComputerClient,
  type ComputerCommand,
  type ComputerCommandResult,
} from '../lib/agentbase-computer';
import { currentAgentBaseProof } from '../lib/request-context';
import { resolveAgentMode } from '../lib/agent-mode';
import { createServiceVerifier } from '../lib/service-verification';
import { checkPreviewApp } from '../lib/app-check';
import { checkPublicPreview, previewBuild } from '../lib/preview-check';
import {
  bindPrdDraft,
  draftProject,
  loadPrdDraft,
  pendingPrdDraft,
  settlePrdDraft,
} from '../lib/prd-drafts';
import { resolveDatabaseSetupMode } from '../lib/database-setup-mode';
import { preserveScaffold, scaffoldRecovery, type ScaffoldCleanup } from '../lib/scaffold-recovery';
import {
  configureProjectAccess,
  projectAccessRequired,
  projectSetupPreflightCommand,
  setupPreflightStatus,
} from '../lib/project-setup-preflight';

export const SCAFFOLD_BUILDER_AGENT_ID = 'scaffold-builder';
const TEMPLATE_REPOSITORY =
  process.env.PRECAST_TEMPLATE_REPOSITORY?.trim() ||
  'https://github.com/jacobfernandez917/precast.git';

/**
 * The stages a failure may leave this attempt's own folder to Trash after: the project was never
 * built. After the build, or when the folder was not claimed, it is kept.
 */
const CLEANABLE_STAGES = new Set([
  'clone',
  'bootstrap',
  'product-input',
  'product',
  'services',
  'service-verification',
  'verify',
  'build',
]);

export const scaffoldProjectInput = z.object({
  projectName: z
    .string()
    .regex(/^[a-z][a-z0-9-]{1,62}$/, 'Use 2–63 lowercase letters, digits, and hyphens.'),
  theme: z
    .enum(['stockholm', 'prague', 'arctic', 'nova', 'melbourne', 'lapland', 'cappadocia'])
    .default('stockholm'),
  services: z.enum(['deferred', 'hannibal-gemini', 'existing-postgres-gemini']).default('deferred'),
  preview: z.enum(['off', 'srv.us']).default('srv.us'),
  prdId: z.string().uuid().optional(),
  brief: prdBlueprintSchema.optional(),
});

const commandResultSchema = z.object({
  id: z.string(),
  label: z.string(),
  state: z.literal('succeeded'),
  stdout: z.string(),
  stderr: z.string(),
});

const scaffoldProjectSuccess = z.object({
  projectName: z.string(),
  projectPath: z.string(),
  theme: z.string(),
  state: z.literal('succeeded'),
  steps: z.array(commandResultSchema),
  services: z
    .object({
      projectName: z.string(),
      applicationId: z.string().uuid(),
      model: z.string(),
      geminiCallVerified: z.literal(true),
      database: z.string(),
      databaseVerified: z.literal(true),
      verificationLocation: z.literal('builder-server'),
      databaseReused: z.literal(true).optional(),
      hannibalInvoked: z.literal(false).optional(),
    })
    .optional(),
  preview: z
    .object({
      provider: z.literal('srv.us'),
      url: z.string().regex(/^https:\/\/[a-z2-7]{26}\.srv\.us$/),
      expiresAt: z.string().datetime(),
      signInRequired: z.literal(true),
    })
    .strict()
    .optional(),
  product: z
    .object({
      title: z.string(),
      sourceName: z.string(),
      sourceHash: z.string(),
      collections: z.array(z.string()),
      documents: z.array(z.string()),
    })
    .optional(),
});

export const scaffoldProjectOutput = z.discriminatedUnion('state', [
  scaffoldProjectSuccess,
  projectAccessRequired,
  scaffoldRecovery,
]);

export async function scaffoldProject(
  input: z.input<typeof scaffoldProjectInput>,
): Promise<z.infer<typeof scaffoldProjectOutput>> {
  const parsed = scaffoldProjectInput.parse(input);
  const templateRevision = z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional()
    .parse(process.env.PRECAST_TEMPLATE_REVISION?.trim() || undefined);
  const pending =
    !parsed.prdId && process.env.PRECAST_PRD_BUILD_ENABLED === '1'
      ? await pendingPrdDraft()
      : undefined;
  // T-349: a pending PRD read for another project does not hold up this one's plain scaffold.
  const pendingFor = pending && draftProject(pending);
  if (pending && (!pendingFor || pendingFor === parsed.projectName))
    throw new Error(
      'This conversation has a pending PRD. Read it successfully and include its draft ID, or explicitly discard it before a plain scaffold. No project was created.',
    );
  if (parsed.prdId && parsed.brief)
    throw new Error(
      'Use the saved PRD or conversational requirements for this build. No project was created.',
    );
  const connected = parsed.services !== 'deferred';
  const reuse = parsed.services === 'existing-postgres-gemini';
  if (connected && (resolveDatabaseSetupMode() === 'existing') !== reuse)
    throw new Error(
      'The requested database setup does not match the operator-approved mode. No project, subscription or database was created.',
    );
  const draft = parsed.prdId ? await loadPrdDraft(parsed.prdId) : undefined;
  const draftFor = draft && draftProject(draft);
  if (draftFor && draftFor !== parsed.projectName)
    throw new Error(
      `That PRD was read for ${draftFor}, so it cannot be the brief for ${parsed.projectName}. No project was created.`,
    );
  if (
    (draft || parsed.brief) &&
    (resolveAgentMode() !== 'scaffold-builder' ||
      process.env.PRECAST_PRD_BUILD_ENABLED !== '1' ||
      !connected)
  )
    throw new Error(
      draft
        ? 'PRD app building requires the enabled builder gate and approved Gemini/Postgres connections. No project was created.'
        : 'Building a conversational product requires the enabled builder gate and approved Gemini/Postgres connections. No project was created.',
    );
  if (
    draft &&
    (!draft.analysis.blueprint ||
      draft.analysis.missingQuestions.length ||
      draft.analysis.unsupportedRequirements.length)
  )
    throw new Error(
      'Resolve the missing or unsupported PRD requirements before building. No project was created.',
    );
  const blueprint = draft?.analysis.blueprint ?? parsed.brief;
  const sourceText =
    draft?.sourceText ??
    (blueprint
      ? [
          '# ' + blueprint.title,
          blueprint.mission,
          ...blueprint.acceptanceCriteria.map((criterion) => '- ' + criterion),
        ].join('\n\n')
      : '');
  const product = blueprint
    ? {
        blueprint,
        sourceText,
        sourceName: draft?.sourceName ?? 'Conversation brief',
        sourceHash: draft?.sourceHash ?? createHash('sha256').update(sourceText).digest('hex'),
        clarifications: draft?.answers ?? [],
      }
    : undefined;
  const previewRequested = connected && parsed.preview === 'srv.us';
  if (
    previewRequested &&
    (resolveAgentMode() !== 'scaffold-builder' ||
      process.env.PRECAST_PROJECT_PREVIEW_ENABLED !== '1')
  )
    throw new Error(
      'A public preview requires approved connected scaffolding and the enabled preview gate. No project was created.',
    );
  if (
    connected &&
    (resolveAgentMode() !== 'scaffold-builder' || process.env.PRECAST_SERVICE_SETUP_ENABLED !== '1')
  ) {
    throw new Error(
      'Connected scaffolding is not enabled for this builder. No project or service was created.',
    );
  }
  const proof = currentAgentBaseProof();
  if (!proof.rayaUserDelegation || !proof.agentbaseChain) {
    throw new Error(
      'Building runs on your 917 Versa Computer, so it has to be asked for in a Versa conversation, where you approve that access. Ask the Scaffold Builder in Versa with the same choices. No project was created.',
    );
  }
  // T-349: from here the draft is this project's brief, so another project cannot reuse it.
  if (draft && parsed.prdId && !draftFor) await bindPrdDraft(parsed.prdId, parsed.projectName);
  const projectPath = `Projects/${parsed.projectName}`;
  const verifier = connected ? createServiceVerifier(parsed.projectName, reuse) : undefined;
  const seed = createHash('sha256')
    .update(
      `${proof.agentbaseChain}\u0000${parsed.projectName}\u0000${parsed.theme}\u0000${parsed.services}\u0000${parsed.preview}\u0000${product ? createHash('sha256').update(JSON.stringify(product)).digest('hex') : ''}`,
    )
    .digest('hex');
  const commands: ComputerCommand[] = [
    {
      id: 'clone',
      label: 'Clone the Precast template',
      executable: 'git' as const,
      argv: [
        'clone',
        '--depth',
        '1',
        '--branch',
        'develop',
        TEMPLATE_REPOSITORY,
        parsed.projectName,
      ],
      cwd: 'Projects',
      timeoutMs: 5 * 60_000,
    },
    {
      id: 'bootstrap',
      label: 'Bootstrap the project',
      executable: 'pnpm' as const,
      argv: [
        'run',
        'bootstrap',
        '--',
        parsed.projectName,
        '--yes',
        '--skip-deps',
        ...(process.env.PRECAST_PACKAGE_IMAGE_ENABLED === '1' ? ['--package-image'] : []),
        '--llm-provider=skip',
        '--db=later',
        `--theme=${parsed.theme}`,
        ...(templateRevision ? [`--expected-template-commit=${templateRevision}`] : []),
      ],
      cwd: projectPath,
      timeoutMs: 30 * 60_000,
      memoryMiB: 3072,
    },
    {
      id: 'verify',
      label: 'Verify the scaffold',
      executable: 'pnpm' as const,
      argv: ['run', 'verify:poc'],
      cwd: projectPath,
      timeoutMs: 20 * 60_000,
      memoryMiB: 3072,
    },
    {
      id: 'build',
      label: 'Build the scaffold',
      executable: 'pnpm' as const,
      // A fresh scaffold is built once. Read matching caches but do not archive a
      // second copy of its complete runtime dependencies into the member's disk.
      argv: ['run', 'build', '--cache=local:r'],
      cwd: projectPath,
      timeoutMs: 30 * 60_000,
      memoryMiB: 3072,
    },
  ];
  if (verifier)
    commands.splice(2, 0, {
      id: 'services',
      label: reuse
        ? 'Connect Gemini and reuse the approved existing Postgres database'
        : 'Connect the approved Hannibal Postgres and Gemini services',
      executable: 'node',
      cwd: projectPath,
      timeoutMs: 10 * 60_000,
      memoryMiB: 512,
      argv: [
        'scripts/setup-services.mjs',
        `--services=${parsed.services}`,
        `--project-name=${parsed.projectName}`,
        `--verification-key=${verifier.publicKey}`,
      ],
      secrets: [
        {
          alias: 'PRECAST_PROJECT_SETUP'.toLowerCase(),
          purpose: `Connect services only for ${parsed.projectName}`,
          project: parsed.projectName,
        },
      ],
    });
  if (product)
    commands.splice(2, 0, {
      id: 'product',
      label: 'Build the requested product',
      executable: 'node',
      argv: ['scripts/apply-prd.mjs', `--project-name=${parsed.projectName}`],
      cwd: projectPath,
      timeoutMs: 60_000,
    });

  const client = new AgentBaseComputerClient(SCAFFOLD_BUILDER_AGENT_ID);
  const { run, lease } = await client.createRun(seed);
  const steps: ComputerCommandResult[] = [];
  let services: z.infer<typeof scaffoldProjectSuccess>['services'];
  let preview: z.infer<typeof scaffoldProjectSuccess>['preview'];
  let failedStage: z.infer<typeof scaffoldRecovery>['failedStage'] = 'admission';
  let projectWriteAttempted = false;
  let serviceSetupAttempted = false;
  let controlEpoch = 0;
  let claimed = false;
  // Names this attempt to the Computer, which trashes only the folder this claim created.
  const claim = createHash('sha256').update(`${seed}\u0000project-claim`).digest('hex');
  try {
    await client.waitUntilRunning(run.id);
    failedStage = 'control';
    controlEpoch = await client.takeControl(run.id, lease.id);
    if (parsed.services !== 'deferred') {
      let status: z.infer<typeof projectAccessRequired>['code'] | 'ready';
      try {
        const result = await client.runCommand(
          run.id,
          lease.id,
          controlEpoch,
          projectSetupPreflightCommand(parsed.projectName, parsed.services),
          seed,
        );
        const checked = setupPreflightStatus.safeParse(result.stdout);
        status =
          checked.success && result.stderr === '' ? checked.data : 'setup_preflight_unavailable';
      } catch {
        // Never forward descriptor, policy, transport or process error bodies.
        status = 'setup_preflight_unavailable';
      }
      if (status !== 'ready') {
        const blocked = configureProjectAccess(parsed.projectName, status);
        await client
          .complete(run.id, lease.id, 'failed', blocked.message, {
            code: status,
            projectName: parsed.projectName,
          })
          .catch(() => undefined);
        return blocked;
      }
    }
    failedStage = 'claim';
    projectWriteAttempted = true;
    const folder = await client.claimProjectFolder(
      run.id,
      lease.id,
      controlEpoch,
      projectPath,
      claim,
      seed,
    );
    if (folder === 'exists') {
      const existing = preserveScaffold(parsed.projectName, 'claim', false, false, {
        kind: 'exists',
      });
      await client.complete(run.id, lease.id, 'failed', existing.message).catch(() => undefined);
      return existing;
    }
    claimed = folder === 'claimed';
    for (const command of commands) {
      if (command.id === 'product' && product) {
        failedStage = 'product-input';
        await client.writeProjectInput(
          run.id,
          lease.id,
          controlEpoch,
          `${projectPath}/.precast/prd-build.json`,
          JSON.stringify({
            projectName: parsed.projectName,
            ...product,
          }),
          seed,
        );
      }
      failedStage = scaffoldRecovery.shape.failedStage.parse(command.id);
      projectWriteAttempted = true;
      if (command.id === 'services') serviceSetupAttempted = true;
      const result = await client.runCommand(run.id, lease.id, controlEpoch, command, seed);
      if (command.id === 'services' && verifier) {
        failedStage = 'service-verification';
        services = await verifier.verify(result.stdout);
        // Only the verified public summary reaches the model. The encrypted receipt stays internal.
        steps.push({
          ...result,
          stdout: reuse
            ? 'Project Application subscribed to Gemini only; real model call and scoped existing Postgres verified. No Hannibal call or database provisioning.'
            : 'Project Application subscribed; Gemini call and scoped Postgres SELECT 1 verified.',
          stderr: '',
        });
      } else steps.push(result);
    }
    if (previewRequested) {
      if (!services) throw new Error('A public preview needs verified project services.');
      const binding = {
        leaseId: lease.id,
        projectPath,
        applicationId: services.applicationId,
        controlEpoch,
      };
      failedStage = 'preview-authorization';
      const approval = await client.projectPreview(run.id, 'authorize', binding);
      if (
        approval.provider !== 'srv.us' ||
        approval.projectPath !== projectPath ||
        approval.applicationId !== services.applicationId ||
        !Number.isFinite(Date.parse(approval.expiresAt))
      )
        throw new Error('The preview authorization did not match this connected project.');
      failedStage = 'preview';
      const result = await client.runCommand(
        run.id,
        lease.id,
        controlEpoch,
        {
          id: 'preview',
          label: 'Start the connected app and its approved public preview',
          executable: 'node',
          cwd: projectPath,
          timeoutMs: 5 * 60_000,
          memoryMiB: 3072,
          argv: [
            'scripts/start-project-preview.mjs',
            '--provider=srv.us',
            `--project-name=${parsed.projectName}`,
            `--expires-at=${approval.expiresAt}`,
          ],
          secrets: [
            {
              alias: 'PRECAST_PROJECT_PREVIEW'.toLowerCase(),
              purpose: `Publish only the approved preview for ${parsed.projectName}`,
            },
          ],
        },
        seed,
      );
      const line = result.stdout
        .split('\n')
        .find((value) => value.startsWith('PRECAST_PROJECT_PREVIEW:'));
      const report = z
        .object({
          projectName: z.literal(parsed.projectName),
          projectPath: z.literal(projectPath),
          applicationId: z.literal(services.applicationId),
          provider: z.literal('srv.us'),
          url: z.string().regex(/^https:\/\/[a-z2-7]{26}\.srv\.us$/),
          expiresAt: z.literal(approval.expiresAt),
          signInRequired: z.literal(true),
        })
        .strict()
        .parse(JSON.parse(line?.slice('PRECAST_PROJECT_PREVIEW:'.length) ?? '{}'));
      // T-351: never hand over a link that has not been seen reaching this app from outside.
      failedStage = 'preview-check';
      await checkPublicPreview(report.url, previewBuild(result.stdout));
      // T-351 (option a): one happy path through the app itself before the link is handed over.
      failedStage = 'app-check';
      const appCheck = await checkPreviewApp(report.url, product?.blueprint.collections ?? []);
      failedStage = 'preview-handoff';
      const ready = await client.projectPreview(run.id, 'handoff', { ...binding, url: report.url });
      preview = scaffoldProjectSuccess.shape.preview.unwrap().parse(ready);
      if (preview.url !== report.url || preview.expiresAt !== approval.expiresAt)
        throw new Error('The handed-over preview changed its URL or approval window.');
      steps.push({
        ...result,
        stdout: [
          "The connected app is running with a verified public sign-in URL: the link was checked from outside and reached this project's app, with sign-in ready.",
          appCheck.state === 'passed'
            ? `In-app check passed: signed up ${appCheck.account}, created one ${appCheck.collection} record, read it back and deleted it. The check account stays in the project.`
            : appCheck.reason === 'no_collections'
              ? 'No in-app check: this project has no product collections to exercise.'
              : 'No in-app check: every collection needs a linked record, so none could be created on its own.',
        ].join(' '),
        stderr: '',
      });
    } else {
      failedStage = 'complete';
      await client.complete(run.id, lease.id, 'succeeded', `Created and verified ${projectPath}.`);
    }
    if (draft) {
      failedStage = 'prd-settlement';
      await settlePrdDraft(draft.id, 'complete');
    }
  } catch {
    let cleanup: ScaffoldCleanup = { kind: 'unclaimed' };
    if (claimed && !CLEANABLE_STAGES.has(failedStage)) cleanup = { kind: 'built' };
    else if (claimed) {
      const trashed = await client.trashClaimedProject(
        run.id,
        lease.id,
        controlEpoch,
        projectPath,
        claim,
        seed,
      );
      cleanup = trashed.trashed
        ? { kind: 'trashed', trashId: trashed.trashId }
        : { kind: 'kept', reason: trashed.reason };
    }
    const recovery = preserveScaffold(
      parsed.projectName,
      failedStage,
      projectWriteAttempted,
      serviceSetupAttempted,
      cleanup,
    );
    await client.complete(run.id, lease.id, 'failed', recovery.message).catch(() => undefined);
    return recovery;
  }
  return {
    projectName: parsed.projectName,
    projectPath,
    theme: parsed.theme,
    state: 'succeeded',
    steps,
    ...(services ? { services } : {}),
    ...(preview ? { preview } : {}),
    ...(product
      ? {
          product: {
            title: product.blueprint.title,
            sourceName: product.sourceName,
            sourceHash: product.sourceHash,
            collections: product.blueprint.collections.map((c) => c.label),
            documents: [
              'docs/PRD.md',
              'docs/DATA_MODEL.md',
              'docs/AGENT_SPEC.md',
              'docs/DESIGN_SYSTEM.md',
            ],
          },
        }
      : {}),
  };
}

export const scaffoldProjectTool = createTool({
  id: 'scaffold-precast-project',
  description:
    'Create one new Precast project in the member Computer Projects folder, then verify and build it. Use only after the user explicitly asks to scaffold a project.',
  inputSchema: scaffoldProjectInput,
  outputSchema: scaffoldProjectOutput,
  execute: async (input) => scaffoldProject(input),
});
