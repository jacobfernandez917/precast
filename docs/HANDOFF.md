# HANDOFF.md — Continuity Plan

> **Purpose.** Single, always-current entry point for any agent about to pick up work. Read this file first; everything you need to take over the last-executed task or continue the next one is captured here.
>
> **Authority.** This doc lives at the top of `docs/`. It is the **only** doc a takeover agent is required to read before doing anything else. Once you've read this, the **Resume prompt** below tells you exactly which other docs to consult.
>
> **Updates.** Every meaningful task closure MUST overwrite §1 + §2 + §4 of this file in the same change set that closes the task. See the enforcement clause in [`CLAUDE.md` §3.5](../CLAUDE.md#35-handoffmd-enforcement--mandatory).
>
> **What this is NOT.** Long-form session history (→ [`PROGRESS.md Session Log`](PROGRESS.md)); architectural rationale (→ [`SPEC.md`](SPEC.md)); the plan being executed (→ `docs/plans/...`). This file is _only_ the single-page continuity checkpoint.

---

## 1. Current state (overwrite on each handoff)

The hosted web app resolves its own origin from trusted runtime configuration. See
[hosted web app deployment](INTEGRATION_AGENTBASE.md#deploy-the-web-app-on-agentbase-dev).

T-636 adds workspace sign-in reuse, publish-and-wait, payer and tool preflight,
structured proxy refusals and approval links. Use the manual **Verify a fresh scaffold**
workflow to reproduce the disposable bootstrap checks.

The hosted Scaffold Builder can collect setup choices in Slack and build on the linked
member's Computer once they review and approve the saved request in 917 Versa. See
[Build from Slack](INTEGRATION_AGENTBASE.md#build-from-slack) for environment requirements.

New web layouts start with an Astryx template review and use the selected APC theme.

New web apps allow inline previews in AgentBase PROD Studio. Connected Versa previews can add
one or more approved HTTPS origins. See the security header configuration in `apps/web/next.config.ts`.

Agents and scripts accept the contract's Versa names beside the Raya ones and still send the
Raya ones. See [Versa names beside the Raya ones](MIGRATIONS.md#versa-names-beside-the-raya-ones).

T-342 routes a confirmed conversational product brief through the existing guarded PRD materializer. PDF builds retain the original attachment source. An explicitly chosen numeric total follows the filtered records.

Precast v0.14.0 packages the scaffold's T-536 hosted lifecycle commands.
Precast v0.14.1 adds offline command help. Use the release
ledger for derived projects and update the Claude Code marketplace for the companion skill.
The new commands require AgentBase T-536 support in the target environment.

This is the neutral Precast starting point. Project mode serves the app's agents; the separately gated scaffold-builder mode creates projects through Versa's Developer Computer.

Connected builds now run a read-only descriptor preflight before clone or PRD project writes.
An exact project mismatch, missing/expired/malformed grant, or unavailable preflight returns a
typed Configure project access blocker. Deferred ordering and service/database namespace rules
are unchanged. The preflight checks structure and binding only; provider validity and any
expiry/binding change after the check remain subject to the existing service stage.

Later failures preserve the directory with a typed recovery result: ownership and unchanged
contents are unproven, rollback is never attempted, and service effects require review once
setup was requested. The workflow cannot safely use check-then-delete or ordinary Trash.

Known carry-forwards: exact `node -e` policy acceptance and a conditional server-side Trash
contract remain unverified because authoritative public platform source was unavailable. No
new route or primitive is invented. Focused checks passed (69 agent cases and 112 web cases,
one pre-existing skip); typecheck and lint passed. Full suites are blocked by sandbox spawn
and loopback-listener restrictions (six web failures; four agent failures plus skipped listener
cases). See `TEST_CASES.md` and the integration guide for the exact limits and platform handoff.

Readable PRDs supply the product brief and field contracts. The builder asks missing questions one at a time, preserves human overrides and pauses, and blocks unsupported scope until it is clarified. Connected previews require the existing saved owner approvals and operator gates. A saved project credential may additionally allow one exact HTTPS Versa parent; only that derived build becomes embeddable, while the default CSP and legacy frame header continue to deny every parent.

The neutral web chat uses Astryx Markdown for completed and streaming agent prose. Its Tiptap
composer serializes rich editor state to Markdown text before A2A, with no raw editor HTML at the
boundary. The baseline browser suite covers formatting, multiline input, safe links, tables and
inert raw HTML.

The agent-mode guard allows exactly the T-341 `precast_project_setup` secret alias, so the agent
suite on develop is green again (card 389).

The scaffold builder's streamed answer reaches the caller again: the A2UI middleware had deleted its
text deltas, and Mastra 1.78 closes a stream with no text of its own (Raya card 446, AGT-062).

`pnpm emit:import-manifest` names the crew's agents under `orchestration.agents`, so AgentBase's
import shows each member before the build (AgentBase card 452, ORCH-MANIFEST-005/006).

A failed AgentBase sign-in is now reported as one, not as a missing agent: discovery's token
failure reads "This app could not sign in to AgentBase.", and token failures carry a `reason`
(AgentBase card 453, WEB-057).

Agents know when they answer in Slack: AgentBase's `agentbase/channel` metadata reaches the
request context, and `withChannelGuidance` gives every agent Slack writing rules on a Slack turn
(AgentBase T-504, AGT-063).

In Slack the Scaffold Builder no longer fails setup on a PRD nobody attached, and says that
building happens in Versa, where its Computer runs (AgentBase T-509, AGT-064).

`pnpm agentbase:import` puts a pushed project on AgentBase without the Studio import pages: the
person signs in in the browser, and the command imports, builds, publishes inside the organization
and subscribes the connected Application (AgentBase T-515, APP-037).

The import command can also find the GitHub App connection, verify access to the repository, attach
MCP listings and check their approval state, read deployment history, and start or stop the hosted
agents. The explicit `--create-variables` action creates a namespace from named keys in local
`.env`. Pass `--no-publish` when the intent is a private build. The deploy command also starts
GitHub App browser approval, updates selected keys by namespace ID, resumes publication for
the recorded source, and can restore a prior successful GitHub deployment commit.

A hosted agent's gateway model calls now forward the `x-agentbase-chain` AgentBase sent with the
turn, so AgentBase can charge the run instead of holding the usage and refusing the agent's image
calls with `402 billing_allocation_unresolved` (AgentBase T-523, AGT-065).

For custom image and video generation, use `agentBaseMediaFetch` so hosted media calls inherit the turn’s signed run context.

Use this document for the derived project's own continuity. Maintainer session notes, operational identifiers and internal validation reports belong in the separate maintainer workspace and require explicit approval before publication.

## 2. Next task (overwrite on each handoff)

Define the project's mission, users, data and acceptance criteria in its feed-forward docs. Check Astryx templates before choosing the first web layout. Configure the approved model and Postgres connection, then run the relevant checks described in `TEST_CASES.md` and `SCRIPTS.md`. Adapt the neutral chat to the product without replacing its safe Markdown boundary or sending Tiptap HTML through A2A. If an embedded Versa preview is required, use the operator-issued setup credential that names its exact HTTPS origin; never add a wildcard or copy an approval between projects.

Obtain the canonical public AgentBase/Versa policy source and verify the exact preflight command;
if disallowed, integrate only a platform-supplied fixed helper or metadata check. Keep all failed
project directories preserved until a conditional server-side rollback contract is available.
Re-run `pnpm verify` in an environment permitting its synthetic subprocess/listener tests before
claiming the full gate is green. See the policy and rollback handoff in
`INTEGRATION_AGENTBASE.md`.

## 3. Resume prompt (paste into the next agent)

> Copy the block below verbatim into whichever agent picks up next. The prompt is self-contained — it tells the agent which docs to read, the authority order between them, and what verification to run before reporting "done".

```
You are taking over work. Read these in order before touching code:

1) docs/HANDOFF.md (this file) — current state + next task + return contract.
2) docs/PROGRESS.md — long-form context for the most recently closed task.
3) The plan file the current task references (linked in §2 above, if applicable). If §2 says "No scheduled next task", instead read PROGRESS.md Task Tracker and pick the highest-priority unchecked task there.

Authority order on disagreement:
- Tech-stack facts (versions, libs, container images, ports) → docs/TECH_STACK.md wins.
- Boilerplate structure (file layout, naming, conventions) → docs/SPEC.md wins.
- Working rules → CLAUDE.md wins.

Execution rules:
- Make atomic changes per task (code + tests + doc updates in one change set).
- Update docs/PROGRESS.md (Last Updated, Session Log, handoff note) on every meaningful change.
- Update docs/HANDOFF.md §1 + §2 + §4 in the SAME change set that closes a task.
- Run all tests listed for the task. If a pre-existing unrelated failure carries forward, document it under "Known carry-forwards" in HANDOFF.md §1.
- Stop after one logical task and report (a) what changed, (b) what tests ran + outcomes, (c) what's next.

Return format:
- Completed: <one-line summary>
- Files changed: <list>
- Tests run + outcomes: <list with green/red>
- Risks / blockers: <list>
- Next: <pointer to HANDOFF.md §2 or the new state thereof>
```

## 4. File map for takeover (always-current)

Web layout guidance lives in `CLAUDE.md`. Record the template reference or custom-layout
rationale in the project's `docs/DESIGN_SYSTEM.md`, using `templates/DESIGN_SYSTEM.md` as a starting point.

Pre-clone access: `lib/project-setup-preflight.ts` owns the fixed descriptor program and typed
blocker; `tools/scaffold-project.ts` executes it before the first project write.
`lib/scaffold-recovery.ts` defines the preservation result for later failures, without cleanup. Its specs cover
synthetic grant validation, command ordering, PRD refusal and suppression of raw errors;
`lib/agentbase-computer.spec.ts` checks the unchanged action bindings and approval fences.

Existing database reuse: `lib/database-setup-mode.ts` validates the operator restriction; `scripts/setup-services.mjs` has a separate no-Hannibal path, while `lib/service-verification.ts` binds the actual database, pooler project, role and three owned schemas. `scripts/start-project-preview.mjs` preserves strict TLS and the saved external approval. `docs/fixtures/scaffold-project-ideas.json` defines ten regression ideas.

PRD review lifecycle: `lib/prd-drafts.ts` retains exact source and unreadable filenames; `tools/read-prd.ts` handles explicit cancellation and distinguishes excluded features; `agents/scaffold-builder.ts` requires confirmed settlement before claiming cancellation.

PRD flow: `middleware/auth.ts` automatically captures the actual attachment before the model; `tools/prepare-scaffold.ts` analyses a still-unprocessed draft through `tools/read-prd.ts`; `lib/prd-drafts.ts` persists the exact source/hash and analysis under the scoped builder memory schema. `prepare-scaffold.ts` merges supplied PRD preferences with human replies and returns one next question. `scaffold-project.ts` uploads only a bounded PRD input into the fresh project; `scripts/apply-prd.mjs` validates its source/hash, refuses customized/symlinked outputs and writes the specs plus `project-brief.ts`. `packages/shared/src/prd.ts` owns the product/record contracts. `PrdWorkspace.tsx`, `api/project-records/route.ts` and `lib/prd-records.ts` implement signed-in CRUD; `e2e/prd-workspace.spec.ts` is the real public acceptance test. `middleware/auth.ts` binds builder memory to verified person/room, preserving project-mode behavior. `AgentChat.tsx` has an assistant presentation for PRD products and the default template demo; both use `RichTextComposer.tsx` and the same safe Markdown surface.

Conversational setup: `apps/agents/src/mastra/tools/prepare-scaffold.ts` returns the next
single question or ready execution request without side effects; its spec covers question
order, supplied answers, explicit defaults, invalid names and deferred connections.
`agents/scaffold-builder.ts` controls the dialogue; `tools/scaffold-project.ts` defaults
connected builds to srv.us while retaining the existing gates.

Automatic previews: `scripts/start-project-preview.mjs` checks the saved project approval,
trusted Postgres role and app readiness; `scripts/preview-tunnel.mjs` owns only the expiring
srv.us SSH connection to the app's loopback web port. `scaffold-project.ts` and
`agentbase-computer.ts` perform authorization and owner handoff through AgentBase.
`scripts/setup-services.mjs` validates the optional exact Versa preview parent and writes it into
the derived environment; the web package loads that sealed environment for its production build,
and `apps/web/next.config.ts` keeps strict frame denial unless the value is present, then emits only
the approved CSP ancestor and drops the incompatible legacy frame header.

Preview streaming: `apps/web/app/lib/chat-stream.ts` sends elapsed-time/result frames and parses
bounded incremental responses; `chat-stream.spec.ts` and `a2a-route.spec.ts` cover framing,
cleanup, errors, identity and pre-stream refusals.

Scaffold coverage: `apps/agents/src/mastra/crew.spec.ts` covers scenario factory selection; `scripts/initial-commit-env.mjs` and `apps/web/test/initial-commit-env.spec.ts` cover initial commits on a fresh Computer. `scripts/setup-services.mjs` and `apps/web/test/setup-services.spec.ts` cover the connected setup; `apps/agents/src/mastra/lib/service-verification.ts` verifies its sealed database receipt; `scaffold-project.spec.ts` covers orchestration and output sanitization. The live runtime uses the existing Precast repository, without a separate management repository.

```
CLAUDE.md                   ← project brief + enforcement rules (auto-read by Claude Code)
README.md                   ← user-facing overview + quick start
package.json                ← root scripts + dependencies
pnpm-workspace.yaml         ← workspace configuration
turbo.json                  ← Turborepo task orchestration
tsconfig.base.json          ← shared TypeScript config
eslint.config.js            ← linting rules
.prettierrc                 ← formatting rules
.editorconfig               ← editor settings
.nvmrc                      ← Node version pin
.env.example                ← env var template (remote/managed infra URLs)
.githooks/pre-commit        ← doc-contract enforcement + lint-staged (native core.hooksPath)
.claude/settings.json       ← Claude Code hooks (PostToolUse, Stop, SessionStart)
docs/HANDOFF.md             ← this file (single-page continuity checkpoint)
docs/PROGRESS.md            ← live session log + task tracker (always update)
docs/SPEC.md                ← canonical boilerplate specification
docs/TECH_STACK.md          ← versions, libs, images, ports (authoritative)
docs/ADRS.md                ← architectural decision records (empty template)
docs/STYLE_GUIDE.md         ← code style + naming conventions
docs/SCRIPTS.md             ← every pnpm script with descriptions
docs/TEST_CASES.md          ← test catalog with traceability
docs/INTEGRATION_AGENTBASE.md ← AgentBase integration guide (reference)
docs/AGENT_SPINUP_PROMPTS.md ← prompts for building agents on Precast (template)
docs/plans/                 ← LIVE plans directory (create as needed)
docs/archive/               ← FROZEN, do-not-parse
apps/agents/src/mastra/index.ts   ← Mastra instance (registers crewAgents(crew), storage, logger, server:45000)
apps/agents/src/mastra/crew.ts    ← mode gate: project crew by default; isolated builder only when explicitly selected
apps/agents/src/mastra/agents/    ← project members + orchestrator + scaffold-builder.ts (fixed Computer workflow)
apps/agents/src/mastra/tools/scaffold-project.ts ← validated clone/bootstrap/verify/build sequence; no arbitrary command input
apps/agents/src/mastra/lib/agentbase-computer.ts ← governed Computer run/action client with signed Versa proof forwarding
apps/agents/src/mastra/lib/crew.ts ← defineCrew()/crewAgents() — N=1 pass-through, activate at 2+, guards; drives registration (and Phase-2 manifest)
apps/agents/src/mastra/lib/agentbase-model.ts ← resolveAgentModel() — org-admin-configured LLM per imported agent, else the agent's own fallback string
apps/agents/src/mastra/lib/storage.ts ← getMastraStore() — the single shared PostgresStore (one connection pool)
apps/agents/src/mastra/lib/memory.ts  ← createAgentMemory() — Memory config + why semanticRecall is off
apps/agents/src/mastra/tools/     ← example-tool.ts (+ .spec.ts) — neutral placeholder
apps/agents/Dockerfile            ← multi-stage build of the Mastra .mastra/output bundle
apps/web/app/                ← layout.tsx, providers.tsx, page.tsx, AgentChat.tsx, RichTextComposer.tsx, EnvironmentNotch.tsx, globals.css
apps/web/app/lib/composer-markdown.ts ← Tiptap JSON to Markdown-only A2A boundary
apps/web/app/lib/a2a-client.ts ← server-only callAgent() (A2A; sends contextId + metadata.resourceId)
apps/web/app/lib/agent-context.ts ← resolveAgentContext() — server-derived resourceId/threadId (multi-tenancy boundary)
apps/web/app/lib/agentbase-auth.ts ← mints/caches the AgentBase Application's OAuth2 client_credentials JWT
apps/web/app/api/            ← route handlers: health/route.ts, a2a/[agentId]/route.ts
apps/web/test/               ← Vitest specs (env schema + fitness guards: a2a-only, docker-build, agent-context)
apps/web/e2e/                ← Playwright UI specs (home.spec.ts)
apps/web/Dockerfile          ← multi-stage build of the Next standalone server
packages/shared/src/         ← env parser (zod, ESM) + Postgres-only DATABASE_URL validation + shared types
templates/                   ← feed-forward planning docs (PRD, DATA_MODEL, AGENT_SPEC, DESIGN_SYSTEM)
scripts/bootstrap.mjs        ← new-project bootstrap (rename + set-ports + deps + reset docs + blank git)
scripts/poc.mjs              ← `pnpm poc`: build both apps, run them on 127.0.0.1, wait for health + sign-in; `pnpm stop`, `pnpm logs`
scripts/set-ports.mjs        ← retarget the agents/web port pair across env/configs/scripts/Dockerfiles/docs
scripts/rename-project.mjs   ← one-shot placeholder rename (walks all source)
scripts/update-deps.mjs      ← update deps to latest compatible + verify
scripts/progress-stamp.mjs   ← PROGRESS.md auto-journal
scripts/emit-import-manifest.mjs ← derive agentbase.import.json requiredEnv from the env schema
```

## 5. Lifecycle — when this file gets updated

- **On every meaningful task closure** — §1 (Current state), §2 (Next task), and §4 (File map for takeover, if files moved) are overwritten by the closing agent in the same change set as the code/doc changes.
- **§3 (Resume prompt) is stable** — only updated when the takeover contract itself changes (very rare).
- **§5 (Lifecycle) is meta** — only updated when this enforcement contract itself changes.

If you are picking up mid-session because the previous agent is unavailable, your first action is to read this file's §1 and §3, then paste §3's resume prompt into your next prompt to whichever agent continues the work. The seam is intentionally one file deep.
