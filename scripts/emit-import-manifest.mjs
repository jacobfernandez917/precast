#!/usr/bin/env node
/**
 * emit-import-manifest.mjs — derive `requiredEnv` for AgentBase's import gate
 * from the single source of truth: the shared zod env schema.
 *
 * AgentBase blocks a repo import until every variable in `agentbase.import.json`
 * `requiredEnv` has a value in the selected namespace/environment ("settle first").
 * Rather than hand-maintain that list (drift-prone), we derive it: a var is
 * REQUIRED iff the schema rejects `undefined` for it (no `.default()`, not
 * `.optional()`). Names only — never values. AgentBase-managed/reserved names
 * are excluded (AgentBase injects them; user vars can't shadow them).
 *
 * It also emits the optional `orchestration` block (the crew front-door
 * contract) from the SAME single source as the Mastra wiring: the orchestrator
 * id is read straight from `ORCHESTRATOR_ID` in `agents/orchestrator.ts`, so the
 * import contract can't drift from `crew.ts`. `members` is deliberately OMITTED
 * — AgentBase discovers the hosted agents post-boot (`GET /api/agents`) and
 * treats every non-orchestrator agent as a member, exactly as it already does
 * for the omitted `agents` list. The block is advisory: AgentBase reconciles it
 * against live discovery, so a single-agent project (whose orchestrator stays
 * dormant, never appearing in discovery) is imported flat.
 *
 * The block also lists the crew's agents under `orchestration.agents` (id and name, the
 * orchestrator first), read from `crew.ts` and each agent module, so AgentBase's import can show
 * every member, named, before the build. It is labels only: AgentBase still discovers which
 * agents the container serves, and the list pins nothing. It deliberately is NOT the top-level
 * `agents`, which AgentBase also uses to bind a model before the first deploy.
 *
 * Run after changing `packages/shared/src/env.ts` or the crew:  pnpm emit:import-manifest
 * The WEB-005 test guards `requiredEnv`; the ORCH-MANIFEST test guards `orchestration`.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distIndex = join(root, 'packages', 'shared', 'dist', 'index.js');
const manifestPath = join(root, 'agentbase.import.json');
const mastraDir = join(root, 'apps', 'agents', 'src', 'mastra');
const orchestratorPath = join(mastraDir, 'agents', 'orchestrator.ts');

/**
 * The Studio import default: "orchestrator-only" registers just the front door
 * (members stay internal — "managed crew", sell the outcome); "full-crew"
 * registers every agent as its own listing ("composable agents"). Kept here as
 * the provider's suggested default; the operator can flip it at import time.
 */
const DEFAULT_IMPORT = 'orchestrator-only';

/** The template's own builder runs alone (no orchestrator), so its import is flat either way. */
const SCAFFOLD_BUILDER_ID = 'scaffold-builder';

/**
 * v0.13.0 — an agent named in the manifest's `computer` block asks the member for Computer
 * access in its own name, so it must be addressable from Raya: "orchestrator-only" would keep
 * it internal. Any such crew member makes the default "full-crew", whatever its id (a derived
 * project's own agent, not just `example-agent`).
 */
export function defaultImportFor(manifest, orchestratorId) {
  const agents = Array.isArray(manifest?.computer?.agents) ? manifest.computer.agents : [];
  return agents.some((id) => id !== orchestratorId && id !== SCAFFOLD_BUILDER_ID)
    ? 'full-crew'
    : DEFAULT_IMPORT;
}

/**
 * Read `ORCHESTRATOR_ID` from the orchestrator agent module — the single source
 * of truth — without importing it (the module pulls in the whole Mastra agent
 * runtime and this script must run in a bare Node/CI context with no DB/LLM env).
 */
export function readOrchestratorId(source) {
  const match = source.match(/export const ORCHESTRATOR_ID\s*=\s*['"]([^'"]+)['"]/);
  if (!match) {
    throw new Error(
      'emit-import-manifest: could not find `export const ORCHESTRATOR_ID = "..."` in ' +
        'apps/agents/src/mastra/agents/orchestrator.ts',
    );
  }
  return match[1];
}

const PLAIN_STRING = /(['"])([^'"\\\n]{1,200})\1/g;

/** `const X = '...'` / `export const X = '...'` in a module's own source. */
function stringConstant(source, name) {
  const match = source.match(
    new RegExp(`(?:^|\\n)\\s*(?:export\\s+)?const\\s+${name}\\s*=\\s*['"]([^'"\\n]+)['"]`),
  );
  return match?.[1] ?? null;
}

/**
 * The id and name an agent module declares in its `new Agent({ ... })`, read as text so this runs
 * without the Mastra runtime. The id is a string or a constant defined in the same module; the
 * name is the last plain string its expression spells out, which for
 * `brief ? \`${brief.title} Assistant\` : 'Example Agent'` is the default, 'Example Agent'.
 */
export function readAgentDeclaration(source, file = 'agent module') {
  const at = source.indexOf('new Agent(');
  if (at === -1) return null;
  const body = source.slice(at);
  const idExpr = body.match(/\bid:\s*([^,\n]+)/)?.[1]?.trim();
  const literal = idExpr?.match(/^(['"])([^'"]+)\1$/)?.[2];
  const id =
    literal ??
    (idExpr && /^[A-Za-z_$][\w$]*$/.test(idExpr) ? stringConstant(source, idExpr) : null);
  if (!id) {
    throw new Error(
      `emit-import-manifest: ${file} builds an Agent whose id is not a string or a constant ` +
        'defined in the same module, so the crew list cannot name it.',
    );
  }
  const nameExpr = body.match(/\bname:\s*([^\n]+)/)?.[1] ?? '';
  let name = null;
  for (const m of nameExpr.matchAll(PLAIN_STRING)) name = m[2];
  return { id, name: name ?? id };
}

/**
 * The crew's agents, orchestrator first, then each member module `crew.ts` imports from
 * `./agents/`, in import order. The template's own scaffold builder runs only in its own mode, so
 * it is not a crew member.
 */
export function readCrewAgents(dir = mastraDir) {
  const crewSource = readFileSync(join(dir, 'crew.ts'), 'utf8');
  const orchestratorSource = readFileSync(join(dir, 'agents', 'orchestrator.ts'), 'utf8');
  const orchestrator = readAgentDeclaration(orchestratorSource, 'agents/orchestrator.ts');
  const members = [];
  for (const m of crewSource.matchAll(/from\s+['"]\.\/agents\/([\w.-]+)['"]/g)) {
    const file = `agents/${m[1]}.ts`;
    if (m[1] === 'orchestrator' || m[1] === SCAFFOLD_BUILDER_ID) continue;
    const declared = readAgentDeclaration(readFileSync(join(dir, file), 'utf8'), file);
    if (declared && declared.id !== SCAFFOLD_BUILDER_ID && declared.id !== orchestrator.id)
      members.push(declared);
  }
  return [orchestrator, ...members];
}

// Kept in sync with AgentBase's RESERVED_ENV_NAMES (env-groups.dto.ts): these are
// injected/controlled by AgentBase, so they must never appear in requiredEnv.
const RESERVED = new Set([
  'AGENT_API_TOKEN',
  'AGENT_INBOUND_TOKEN',
  'PORT',
  'MASTRA_PORT',
  'MASTRA_HOST',
]);

export function requiredEnvNames(envSchema) {
  return Object.entries(envSchema.shape)
    .filter(([, field]) => !field.isOptional()) // rejects undefined ⇒ required
    .map(([name]) => name)
    .filter((name) => !RESERVED.has(name))
    .sort();
}

// Only run the file-writing side when invoked directly (the test imports the fn).
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!existsSync(distIndex)) {
    execFileSync('pnpm', ['--filter', '@precast/shared', 'build'], { cwd: root, stdio: 'inherit' });
  }
  const { EnvSchema } = await import(pathToFileURL(distIndex).href);
  const required = requiredEnvNames(EnvSchema);

  const orchestratorId = readOrchestratorId(readFileSync(orchestratorPath, 'utf8'));

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.requiredEnv = required;
  manifest.orchestration = {
    orchestrator: orchestratorId,
    defaultImport: defaultImportFor(manifest, orchestratorId),
    agents: readCrewAgents(),
  };
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log('agentbase.import.json requiredEnv =', JSON.stringify(required));
  console.log('agentbase.import.json orchestration =', JSON.stringify(manifest.orchestration));
}
