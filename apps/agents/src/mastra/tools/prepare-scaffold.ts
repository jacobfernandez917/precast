import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { scaffoldProjectInput } from './scaffold-project';
import { bindPrdDraft, draftProject, loadPrdDraft, pendingPrdDraft } from '../lib/prd-drafts';
import { readPrd } from './read-prd';
import { resolveDatabaseSetupMode } from '../lib/database-setup-mode';
import { setPendingSlackScaffold } from '../lib/request-context';

export const scaffoldPreferences = z.object({
  projectName: z.string().optional(),
  model: z.enum(['gemini', 'later']).optional(),
  theme: scaffoldProjectInput.shape.theme.removeDefault().optional(),
  database: z.enum(['managed-postgres', 'existing-postgres', 'later']).optional(),
  useDefaults: z.boolean().default(false),
  prdId: z.string().uuid().optional(),
  brief: scaffoldProjectInput.shape.brief,
  preview: scaffoldProjectInput.shape.preview.removeDefault().optional(),
  requestSlackApproval: z.boolean().optional(),
});

const preparationResult = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('question'),
    field: z.enum(['projectName', 'model', 'theme', 'database', 'product']),
    question: z.string(),
  }),
  z.object({
    state: z.literal('ready'),
    execution: scaffoldProjectInput,
    note: z.string(),
  }),
]);

/** Mirror bootstrap's question order without touching a Computer or requesting secrets. */
export function prepareScaffold(
  input: z.input<typeof scaffoldPreferences>,
): z.infer<typeof preparationResult> {
  const preferences = scaffoldPreferences.parse(input);
  const projectName = scaffoldProjectInput.shape.projectName.safeParse(preferences.projectName);
  if (!projectName.success)
    return {
      state: 'question',
      field: 'projectName',
      question:
        'What would you like to call the project? Use 2–63 lowercase letters, digits and hyphens, starting with a letter, such as budget-tracker.',
    };

  const model = preferences.model ?? (preferences.useDefaults ? 'gemini' : undefined);
  if (!model)
    return {
      state: 'question',
      field: 'model',
      question:
        'Would you like to use the approved Gemini model connection, or connect a model later?',
    };

  const theme = preferences.theme ?? (preferences.useDefaults ? 'stockholm' : undefined);
  if (!theme)
    return {
      state: 'question',
      field: 'theme',
      question:
        'Which visual theme would you like: Stockholm (the default), Prague, Arctic, Nova, Melbourne, Lapland or Cappadocia?',
    };

  const reuseOnly = resolveDatabaseSetupMode() === 'existing';
  const database =
    preferences.database ??
    (preferences.useDefaults ? (reuseOnly ? 'existing-postgres' : 'managed-postgres') : undefined);
  if (!database)
    return {
      state: 'question',
      field: 'database',
      question: reuseOnly
        ? 'Would you like to use the database already approved for this builder, or connect a database later?'
        : 'Would you like a managed Postgres database now, or leave database setup for later?',
    };

  const connected = model === 'gemini' && database !== 'later';
  const reuse = connected && (reuseOnly || database === 'existing-postgres');
  if ((preferences.brief || preferences.prdId) && !connected)
    return {
      state: 'question',
      field: 'product',
      question:
        'Building this app needs approved Gemini and Postgres connections. Would you like to connect both now, or pause the app build?',
    };
  const preview = connected ? (preferences.preview ?? 'srv.us') : 'off';
  return {
    state: 'ready',
    execution: {
      projectName: projectName.data,
      theme,
      services: connected ? (reuse ? 'existing-postgres-gemini' : 'hannibal-gemini') : 'deferred',
      preview,
      ...(preferences.brief ? { brief: preferences.brief } : {}),
      ...(preferences.prdId ? { prdId: preferences.prdId } : {}),
    },
    note: reuse
      ? preview === 'off'
        ? 'Reuse only the saved approved database and connect Gemini. Keep the preview private. No database will be provisioned.'
        : 'Reuse only the saved approved database, connect Gemini, then start the app and return its verified public link. No database will be provisioned.'
      : connected
        ? preview === 'off'
          ? 'Use the saved approved connections and keep the preview private.'
          : 'Use the saved approved connections, then start the app and return its verified public link automatically.'
        : 'This builder connects Gemini and managed Postgres together. Because a connection was deferred, both connections and the public preview remain deferred; the project will be scaffolded and built only.',
  };
}

export async function prepareScaffoldWithPrd(
  input: z.input<typeof scaffoldPreferences>,
): Promise<z.infer<typeof preparationResult>> {
  if (!input.prdId && process.env.PRECAST_PRD_BUILD_ENABLED === '1') {
    const pending = await pendingPrdDraft();
    // T-349: a pending PRD read for another project is not this request's brief.
    const bound = pending && draftProject(pending);
    if (pending && (!bound || !input.projectName || bound === input.projectName))
      input = { ...input, prdId: pending.id };
  }
  if (!input.prdId) return prepareScaffold(input);
  const draft = await loadPrdDraft(input.prdId);
  const bound = draftProject(draft);
  if (bound && input.projectName && bound !== input.projectName)
    return {
      state: 'question',
      field: 'projectName',
      question: `That PRD was read for ${bound}. Should I build ${bound} from it, or build ${input.projectName} from this message instead?`,
    };
  if (draft.sourceComplete === false)
    return {
      state: 'question',
      field: 'product',
      question:
        'Could you attach one complete, readable PDF PRD so I can build from all of its requirements?',
    };
  const { analysis } = draft.analysed === false ? await readPrd({ draftId: draft.id }) : draft;
  if (analysis.unsupportedRequirements.length)
    return {
      state: 'question',
      field: 'product',
      question: `The PRD requires ${analysis.unsupportedRequirements.join('; ')}. Those capabilities are not available in this builder. Would you like to revise the initial scope to its supported record-management and assistant features?`,
    };
  if (analysis.missingQuestions.length || !analysis.blueprint)
    return {
      state: 'question',
      field: 'product',
      question: analysis.missingQuestions[0] ?? 'What records and fields should the app manage?',
    };
  const inferred = Object.fromEntries(
    ['projectName', 'model', 'theme', 'database'].flatMap((key) => {
      const value = analysis[key as keyof typeof analysis];
      return value == null ? [] : [[key, value]];
    }),
  );
  const supplied = Object.fromEntries(
    Object.entries(input).filter(([key, value]) => key !== 'brief' && value !== undefined),
  );
  const result = prepareScaffold({ ...inferred, ...supplied });
  if (result.state === 'ready') await bindPrdDraft(input.prdId, result.execution.projectName);
  return result;
}

export const prepareScaffoldTool = createTool({
  id: 'prepare-precast-project',
  description:
    'Before scaffolding, supply only the preferences the user has given for this project. Returns one next question in bootstrap order, or the ready execution request. It does not run a build. For an explicit Slack build request, set requestSlackApproval so the platform can offer approval once choices are ready. Set useDefaults only if the user explicitly asks to use defaults.',
  inputSchema: scaffoldPreferences,
  outputSchema: preparationResult,
  execute: async (input) => {
    const prepared = await prepareScaffoldWithPrd(input);
    if (input.requestSlackApproval && prepared.state === 'ready' && !prepared.execution.prdId) {
      setPendingSlackScaffold(prepared.execution);
    }
    return prepared;
  },
});
