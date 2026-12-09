import { z } from 'zod';

export const scaffoldRecovery = z.object({
  state: z.literal('recovery_required'),
  code: z.literal('scaffold_preserved'),
  projectName: z.string(),
  projectPath: z.string(),
  failedStage: z.enum([
    'admission',
    'control',
    'claim',
    'clone',
    'bootstrap',
    'product-input',
    'product',
    'services',
    'service-verification',
    'verify',
    'build',
    'preview-authorization',
    'preview',
    'preview-check',
    'app-check',
    'preview-handoff',
    'complete',
    'prd-settlement',
  ]),
  filesystem: z.enum(['not_touched', 'preserved_uninspected', 'moved_to_trash']),
  creationOwnership: z.enum(['proven', 'unproven']),
  rollback: z.enum(['not_attempted', 'moved_to_trash', 'kept']),
  rollbackReason: z.enum([
    // No claim: an older Computer image, or the attempt stopped before it made one.
    'conditional_rollback_unavailable',
    // The folder was already there; the attempt never created or changed it.
    'project_folder_exists',
    // The project was built; what failed came after, so the folder is kept.
    'project_built',
    // Created by this attempt and unchanged, so it went to Trash.
    'own_unchanged_folder',
    // The Computer kept it: changed after creation, or not provably this attempt's.
    'folder_changed',
    'ownership_unproven',
    'cleanup_unavailable',
  ]),
  trashId: z.string().optional(),
  serviceEffects: z.enum(['not_requested', 'review_required']),
  nextAction: z.enum([
    'Review preserved project',
    'Restore from Trash to review',
    'Choose another project name',
  ]),
  automaticRetry: z.literal(false),
  message: z.string(),
});

type Recovery = z.infer<typeof scaffoldRecovery>;

/** What happened to the project folder after the failure. */
export type ScaffoldCleanup =
  | { kind: 'unclaimed' }
  | { kind: 'exists' }
  | { kind: 'built' }
  | { kind: 'trashed'; trashId: string }
  | { kind: 'kept'; reason: string };

function keptReason(reason: string): Recovery['rollbackReason'] {
  if (reason === 'claim_changed' || reason === 'stale_control_epoch') return 'folder_changed';
  if (reason === 'claim_unproven') return 'ownership_unproven';
  return 'cleanup_unavailable';
}

export function preserveScaffold(
  projectName: string,
  failedStage: Recovery['failedStage'],
  projectWriteAttempted: boolean,
  serviceSetupAttempted: boolean,
  cleanup: ScaffoldCleanup = { kind: 'unclaimed' },
): Recovery {
  const projectPath = `Projects/${projectName}`;
  const services = serviceSetupAttempted
    ? 'Service setup may have changed external state. Review that outcome before retrying; no database or service cleanup was requested.'
    : 'Service setup was not requested.';
  const base = {
    state: 'recovery_required' as const,
    code: 'scaffold_preserved' as const,
    projectName,
    projectPath,
    failedStage,
    serviceEffects: serviceSetupAttempted
      ? ('review_required' as const)
      : ('not_requested' as const),
    automaticRetry: false as const,
  };
  switch (cleanup.kind) {
    case 'exists':
      return {
        ...base,
        filesystem: 'not_touched',
        creationOwnership: 'unproven',
        rollback: 'not_attempted',
        rollbackReason: 'project_folder_exists',
        nextAction: 'Choose another project name',
        message: `${projectPath} already exists, so nothing was created or changed in it. Choose another project name, or move that folder first.`,
      };
    case 'trashed':
      return {
        ...base,
        filesystem: 'moved_to_trash',
        creationOwnership: 'proven',
        rollback: 'moved_to_trash',
        rollbackReason: 'own_unchanged_folder',
        trashId: cleanup.trashId,
        nextAction: 'Restore from Trash to review',
        message:
          `Scaffolding stopped at ${failedStage}. ${projectPath} was created by this attempt and nobody changed it, so it was moved to Trash; restore it from Trash to look at it. ` +
          services,
      };
    case 'kept':
    case 'built': {
      const reason = cleanup.kind === 'built' ? 'project_built' : keptReason(cleanup.reason);
      const why =
        reason === 'project_built'
          ? 'The project was built before the failure, so it was kept.'
          : reason === 'folder_changed'
            ? 'It changed after this attempt created it, or someone took over the Computer, so it was kept.'
            : reason === 'ownership_unproven'
              ? 'The Computer could not show this attempt created it, so it was kept.'
              : 'Moving it to Trash did not complete, so it was kept.';
      return {
        ...base,
        filesystem: 'preserved_uninspected',
        creationOwnership: 'proven',
        rollback: 'kept',
        rollbackReason: reason,
        nextAction: 'Review preserved project',
        message: `Scaffolding stopped at ${failedStage}. ${why} Review ${projectPath} before continuing. ${services}`,
      };
    }
    case 'unclaimed':
      return {
        ...base,
        filesystem: projectWriteAttempted ? 'preserved_uninspected' : 'not_touched',
        creationOwnership: 'unproven',
        rollback: 'not_attempted',
        rollbackReason: 'conditional_rollback_unavailable',
        nextAction: 'Review preserved project',
        message:
          `Scaffolding stopped at ${failedStage}. No cleanup was attempted. ` +
          `The owner/operator must inspect ${projectPath} and the Computer action status before continuing; its existence, exclusive creation and unchanged contents are not proven. ` +
          (serviceSetupAttempted
            ? services
            : 'Service setup was not requested. Preserve any existing or changed files; no automatic retry or deletion is safe.'),
      };
  }
}
