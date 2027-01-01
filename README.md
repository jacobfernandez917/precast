# Precast

**The kit for building agents on AgentBase.** A Precast project is a TypeScript monorepo with a Mastra agents app, a Next.js web app on the APC Design System, a Postgres database provisioned for it, and a documentation contract that lets any coding agent pick the work up without losing context. It runs on AgentBase: the organisation's gateway supplies the model, the proxy carries every call, and AgentBase hosts the agents once they are imported.

Most people drive it from Claude Code with the Precast plugin and never type a command: the five phrases below each map to one skill. Engineers get the same five things as `pnpm` scripts. Either way, when something fails the answer is one line with the fix, not a stack trace.

---

## What you can say

| Say                                    | What happens                                                                                                                                           | Skill      | Command               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | --------------------- |
| "start a project" (or hand over a PRD) | Eight questions in three waves, the scaffold, a Postgres database, and the first screen or agent running in front of you                               | `scaffold` | `pnpm bootstrap`      |
| "show it to me"                        | The stack is built and started; you get the real `http://localhost:<port>` and what to click                                                           | `show`     | `pnpm poc`            |
| "connect my AgentBase"                 | Where to find your Application's details in Studio; the secret typed in your own terminal; the connection proven before it is saved                    | `connect`  | `pnpm connect`        |
| "put it on AgentBase"                  | Pushed to GitHub, imported so AgentBase builds and hosts the agents, your Application subscribed, the web app switched over, one chat turn to prove it | `deploy`   | a Studio walkthrough  |
| "update it"                            | Later Precast improvements pulled into the project, manual steps included                                                                              | `upgrade`  | `pnpm precast:update` |

The plugin lives at [precast-plugin](https://github.com/jacobfernandez917/precast-plugin): `/plugin marketplace add jacobfernandez917/precast-plugin`, then `/plugin install precast@917v`.

---

## What you get

- **Monorepo structure** — pnpm workspaces + Turborepo (`apps/*` deployables, `packages/*` shared libs).
- **Documentation contract** — a `CLAUDE.md → HANDOFF.md → PROGRESS.md → authoritative docs` chain that keeps context flowing between sessions and agents.
- **Guardrails** — pre-commit doc-contract enforcement, lint-staged, EditorConfig, zod-based env validation, and fitness tests (A2A-only web→agents, rename-proof Docker builds). Both apps' `dev` scripts build `@precast/shared` and `@precast/a2ui` first, so a fresh scaffold's first `pnpm dev` never trips a missing-`dist` error.
- **Progress automation** — Claude Code hooks auto-journal every edit into `PROGRESS.md`.
- **Neutral runnable starters** — a **Mastra** agent API (a placeholder example agent + tool + durable memory, served with a Studio playground) and a **Next.js** web app (App Router, **Astryx** components coloured by the **APC Design System**, safe Markdown replies, and a **Tiptap** rich-message composer) on a shared TypeScript package, plus sign-in inside the web app and `pnpm poc` to run both on your computer with Node alone, while **Postgres and Redis** are used as **remote/managed** services via `.env`. They carry no domain — just enough to prove the wiring, build, type-check, lint, and test green out of the box. You build the real structure from the feed-forward docs + tech stack.
- **Feed-forward planning templates** — PRD, data model, agent spec, and a design system guide in `templates/`, each a worked example you copy into `docs/` and fill in before building.
- **PRD-driven scaffolding** — already have a PRD? Hand it to your coding agent ("scaffold from this PRD") and it expands the PRD into the feed-forward docs and stubs the agents/UI, asking about anything vague. Drop the PRD at `docs/PRD.md`. (Delivered via the Precast scaffold skill; see `templates/PRD.md` for the shape — a loose PRD works too.)
- **Mocks for missing dependencies** — when an external REST API, MCP server, or A2A agent is referenced but you haven't supplied the real one, the scaffold generates a **standards-conforming mock** (real service interface, realistic payloads, swappable by config) so the MVP runs end-to-end. Real config in `.env` → the real dependency is used instead. Never mocks over something you provided.
- **Hosted on AgentBase, chosen up front** — the scaffold asks how the project will run and wires it accordingly: **Imported** (AgentBase imports the repository and hosts it, the default) or **External** (you host the agents and register their address; AgentBase proxies to them). There is no mode without AgentBase. This keeps or drops `agentbase.import.json` and points at the right onboarding path — see [docs/INTEGRATION_AGENTBASE.md](docs/INTEGRATION_AGENTBASE.md).
- Ready for Slack once it is on AgentBase: connect an agent from its page in Studio and people can mention it in a channel, reply in its thread, or message it directly. AgentBase tells the agent which of those it is, and every agent here then writes for Slack (Slack formatting, short replies, one question at a time, no cards). The Scaffold Builder can collect setup choices in Slack and post a 917 Versa approval link. After approval it builds on your Versa Computer and posts the result in the same Slack thread. See [docs/INTEGRATION_AGENTBASE.md](docs/INTEGRATION_AGENTBASE.md) §7.15.
- Telemetry reaches AgentBase without setup when it hosts the agents: traces (continuing the proxy's trace through every crew hop), memory and CPU metrics, and one log record per call, on the agent's Telemetry page. A self-hosted project sets two variables with a key from Studio. Prompts, completions and credentials never leave the container.
- Hosted agents' model calls are charged to the run that made them: each call passes back the run AgentBase named on the request (`x-agentbase-chain`), so an image or video call is not refused for usage nobody could be charged for.
- **Seven APC Design System themes, chosen at scaffold time** — **Stockholm**, **Prague**, **Arctic** (Arctic Night 2.0), **Nova**, **Melbourne**, **Lapland**, **Cappadocia**, previewable at **[apc-design-system.917v.dev](https://apc-design-system.917v.dev)**. They layer onto Astryx as token overrides (light + dark per theme), so switching is `pnpm set-theme <name>` rather than a UI rewrite. See [docs/DESIGN_SYSTEM_APC.md](docs/DESIGN_SYSTEM_APC.md).
- **Default web layouts** include Astryx Login Split with a replaceable image and a text-chat fallback with prompt suggestions and local history. Scaffold uses the chat landing only when the project inputs leave the UI unspecified.
- **Designs the UI when you don't** — no mockups? The scaffold checks the [Astryx template gallery](https://astryx.atmeta.com/templates) for a suitable layout, then adapts it with **Astryx** components on APC tokens, with real human-facing copy (no internal jargon or placeholders) and realistic mock data so screens look real out of the box. Provide a design and it follows yours instead.

See [docs/TECH_STACK.md](docs/TECH_STACK.md) for the pinned versions of everything.

### One repository, gated agent modes

Ask the scaffold builder to create a project. It follows Precast's setup conversationally:
project name → model connection → visual theme → database, asking one missing question at a
time and remembering your answers. You can provide choices up front or explicitly ask for
defaults (approved Gemini, Stockholm and managed Postgres); there is no required bundled prompt.

Connected builds automatically start the app on the Versa Computer and return its verified
srv.us URL and expiry. You do not need to ask for a tunnel or choose a provider. The builder
and API preview flags and saved project approvals must already be enabled by the operator.
Before it returns the URL, the builder opens the link itself and checks that it reaches this
project's app with sign-in ready. A link that does not is reported as a failed preview, never
as a working one.
For a project built from a PRD, it then tries the app once: it signs up a throwaway
`precast-check-…@example.invalid` account, adds one record, reads it back and deletes it. The
check account stays in the project. If any step fails, the link is not handed over.
When the saved project credential names the exact Versa HTTPS origin, that build can also appear
inside Versa's toggleable Preview pane. The production web build reads that sealed project
environment before generating its response headers. New Precast web apps allow inline previews
in AgentBase PROD Studio by default. The credential adds one exact HTTPS origin, or several
separated by commas. HTTP, wildcard and path-bearing origins are rejected.
The public app keeps sign-in; stopping the Computer, handing back owner control or expiry
ends the preview. You can explicitly request a private build. Deferring either connection
currently defers both connections and the public preview. Connected previews support public sign-up and authenticated Gemini conversations.

Attach a readable PDF PRD and ask the Versa builder to create the app. With the PRD build gate enabled, it automatically saves the exact extracted document before the first model turn, derives the product specification, and asks only missing or ambiguous questions, one at a time. Explicit choices in the PRD are reused; your replies can override them. It creates `docs/PRD.md`, the data/agent/design specs, and a working app before verification and build.

Excluded or deferred features do not become build requirements. Cancelling a PRD clears its saved draft, including an unreadable attachment; a failed read still leaves a blocked draft until you replace or discard it. Later human setup choices are validated against your clarification as well as the original PDF.

The current PRD app supports private per-account collections, typed fields and allowed values, searchable create/edit/delete flows, durable Postgres and a product-specific Gemini assistant. The product assistant uses a simple conversation screen and works with details supplied in chat. Shared team permissions, relationships, automation, payments and additional external integrations require a scope clarification; the builder never silently claims them. Missing, truncated or unsuccessfully analysed PDF text blocks the build; it never silently becomes an ordinary scaffold. Draft and memory ownership use the verified Versa sign-in identity, independently of any connected-service identity. Connected PRD builds automatically return the approved srv.us preview.

The web chat renders completed and in-progress agent text as safe, streaming-aware Markdown,
including headings, lists, tables, task lists, code and external links. Raw HTML is inert and unsafe
link destinations never become navigation. Its Tiptap composer supports inline emphasis and lists,
uses Enter to send and Shift+Enter for a line break, and serializes the editor document to Markdown
text rather than sending HTML through A2A. Existing JSON clients keep their response contract;
sign-in, rate limits and server-derived conversation ownership apply before a stream opens. The
current upstream A2A call returns the answer at completion, so this is progress streaming rather
than token-by-token output.

The connected setup's Gemini check allows 1024 output tokens so reasoning-capable models can return a visible verification response. A failed model check stops before any database request.

An operator can set `PRECAST_DATABASE_SETUP_MODE=existing` to reuse an approved existing Postgres database. That mode subscribes only to Gemini and refuses the provisioning path before a Computer run; it never calls Hannibal. The saved setup credential carries the connection privately. The operator prepares a restricted role and the project's auth, agent-memory and app schemas inside that database. Reuse-mode web startup verifies those schemas and their owner without requesting database CREATE privilege. Sign-in migrations use the owned auth search path so the migration library does not attempt schema creation. Reuse mode gives each project a unique database namespace, while ordinary projects keep their existing schema names. The builder verifies trusted TLS, the database identity and schema ownership. Supabase shared pooling also requires the approved project reference; an optional provider CA must match its operator-pinned fingerprint. Test reset/truncation stays outside Versa and Precast. Ten varied project fixtures are in `docs/fixtures/scaffold-project-ideas.json`. Automated scaffolds use the committed frozen lock through `--skip-deps`; manual bootstrap retains its default compatible update. Frozen installs limit parallel downloads to four and package build processes to one to reduce memory pressure on the Computer. Bootstrap reports a child termination signal or spawn error when an exit code is unavailable. The parameterized public browser test is `apps/web/e2e/scaffold-fixture.spec.ts` (`SCAFFOLD_E2E_CASE` 1–10 and `PRD_E2E_BASE_URL`). Internal validation reports and deployment notes are kept outside this template.

With `PRECAST_PACKAGE_IMAGE_ENABLED=1`, the scaffold builder first restores the exact lockfile
dependency graph from the read-only package archive baked into its signed Developer Computer
image. It verifies the graph, Node major, pnpm version, platform, archive size and SHA-256 before
extraction. A missing, stale or damaged archive falls back to the same bounded frozen install, so
the warm path never changes project output or requires Docker inside the Computer.

Choose Gemini and a managed Postgres database in the conversation to enable connected scaffolding. Hannibal provides the database behind the scenes. This requires the operator setting, an approved database host, and the member-approved `precast_project_setup` secret alias bound to one project Application and exact listings. Deferred scaffolding requests no secret. See [Connected scaffolding](docs/INTEGRATION_AGENTBASE.md#connected-scaffolding).

Before cloning a connected project, the builder now checks the approved setup descriptor for
the exact project name, credential shape and expiry without writing project files or contacting
services. Missing, expired or mismatched access returns **Configure project access** and stops;
the owner/operator must resolve access outside chat without changing another project's binding.
The check does not authenticate the credential with a provider. Service verification still runs
after bootstrap, and deferred builds keep their existing behavior. See the
[preflight contract and platform handoff](docs/INTEGRATION_AGENTBASE.md#setup-preflight-and-platform-handoff)
for the limits of this check and the remaining AgentBase/Versa work.

If a later step fails, the builder returns **Review preserved project**, including the failed
stage and whether service effects need review. It does not delete or trash the directory,
retry automatically, or clean up services. The current workflow cannot prove exclusive creation
and unchanged contents atomically. A successful clone alone is insufficient evidence. The
exact preflight command's platform policy acceptance still requires source confirmation;
unsupported or refused execution stops before clone.

On a fresh Computer without a Git identity, bootstrap uses `Project Scaffold <scaffold@localhost>` for the initial local commit. Configured member identities and explicit author overrides take precedence; Git configuration is never changed.

Precast remains the single source repository. `PRECAST_AGENT_MODE=project` (the default) constructs and serves only the existing project crew. `PRECAST_AGENT_MODE=scaffold-builder` constructs and serves only `scaffold-builder`, which can create a new project in the Versa member's `Projects` folder after that member approves Developer Computer access. Mode-selection identifiers stay valid when bootstrap renames a project. Agent factories keep unused memory, tools, and MCP preflight inactive and avoid circular dynamic imports in Mastra's deployed bundle.

The builder has no free-form command tool. Its workflow is fixed to clone this Precast repository, run the non-interactive bootstrap, run `pnpm verify:poc`, and run `pnpm build`, returning the output of each completed step. It creates no remote repository. Its Computer proposal requests only `github.com` and `registry.npmjs.org` for the template and dependencies, plus the `precast_project_setup` secret alias for connected scaffolding. AgentBase scopes the Computer proposal to the `scaffold-builder` agent id, so importing the same repository in normal project mode does not grant Computer access to the placeholder or project agents.

`agentbase.import.json` names the crew's agents under `orchestration.agents` (written by `pnpm emit:import-manifest` from `crew.ts`), so AgentBase's import lists each member before the build and lets you register the full crew, some members, or only the orchestrator.

The builder's streamed replies (`message/stream`) carry its answer whole: the text is held until the turn ends, cleaned of internal markers, and sent as one artifact update before the closing frame.

---

---

## Getting started, in that order

### 1. Connect my AgentBase

You need the current Node LTS with pnpm (`.nvmrc` says `lts/*`; `nvm install` picks it up) and an AgentBase **Application**. Nothing else runs on your computer: no Docker, no database. The Application is how a project gets its model, reaches tools and is hosted; four values identify it, and they are all in AgentBase Studio: open **Applications**, create one named after the project (or open one you already use), and on its **Precast** tab take the **Client ID**, the **client secret** (it has its own copy button), the **Token URL** (ending in `/protocol/openid-connect/token`) and the **AgentBase API base URL**. **Copy for Precast** copies all but the secret as one block.

A new project asks for these at `pnpm bootstrap` (step 2). An existing project takes them with:

```bash
pnpm connect            # asks for whatever .env is missing; the secret is typed hidden
pnpm connect --check    # prove what .env already holds; writes nothing
```

`connect` mints a token with the id and secret, lists the models published to the Application, checks the chosen one is among them, and only then writes `.env`. Leave the model off the first run and it prints the list to choose from. Models come from the organisation's AgentBase gateway; no vendor API key is held anywhere in a project.

### 2. Start a project

Precast is a launch pad for **new, independent projects**. Clone it, then run `pnpm bootstrap` — which wipes the inherited history and re-inits a blank repo, making the copy yours.

```bash
git clone <precast-url> my-project
cd my-project
```

One command turns Precast into your project:

```bash
pnpm install        # so the script can run
pnpm bootstrap      # interactive, or: pnpm bootstrap my-project
```

`bootstrap` (see [scripts/bootstrap.mjs](scripts/bootstrap.mjs)) will:

1. **Ask for the project name**, then show an **auto-picked port pair** for the two apps: a random, verified-free, **consecutive** pair in `45000`–`49100` (agents / web, e.g. `45000` / `45001`). Press Enter to accept, or type a base port for the block. Random-and-free means two Precast projects on one machine never fight over `3000`/`4111`; staying under `49152` keeps the ports out of the OS ephemeral range, where an outbound socket could grab one first.
2. **Ask where the model comes from**: your AgentBase Application (API base URL, token URL, client id, and the secret typed hidden) plus the model slug, the same values `pnpm connect` takes later. No vendor key is ever asked for.
3. **Ask which APC Design System theme** the web app should use — **Stockholm** (default), **Prague**, **Arctic** (Arctic Night 2.0), **Nova**, **Melbourne**, **Lapland**, or **Cappadocia**. Preview them at **[apc-design-system.917v.dev](https://apc-design-system.917v.dev)**; change your mind later with `pnpm set-theme <name>`.
4. **Ask where the Postgres database comes from**: have the database agent on AgentBase create one now (`--db=provision`; it asks through the project's AgentBase Application, so you need no database credential, and writes `DATABASE_URL` only after the new database answers), paste a URL you already have (`--db=postgresql://…`), or decide later (`--db=later`, then `pnpm db:provision` any time).
5. **Rename** the `precast` placeholder to your project name everywhere it matters.
6. **Apply the chosen ports and theme** across `.env.example`, config, pnpm scripts, the Dockerfiles, and docs.
7. **Update dependencies** to their latest compatible versions.
8. **Record where this project came from** in `precast.lock.json`, then **delete Precast's git history** and re-initialize a **blank repo on the `develop` branch** with a single initial commit, hooks activated.
9. **Create `.env` from `.env.example`** with everything you answered, and say what is still missing.

Non-interactively, pass flags: `pnpm bootstrap my-project --llm-provider=agentbase --agentbase-url=… --agentbase-token-url=… --agentbase-client-id=… --agentbase-client-secret=… --agentbase-model=<slug> --db=<postgresql://…> --theme=arctic`. Ports are auto-picked unless you pin them (`--mastra-port=45000 --web-port=45001`, either one) or keep the current ones (`--ports=keep`).

### 3. Show it to me

Precast's fastest path to something you can look at is `pnpm poc`. It needs nothing beyond Node and pnpm.

```bash
pnpm poc            # build both apps, start them, wait for health and sign-in, print the URLs
pnpm poc web        # after a change: rebuild and restart only the web app (or agents)
pnpm logs           # what each app wrote last (pnpm logs web for one)
pnpm stop           # stop both
```

`pnpm poc` is the "show me something" command. It checks Node (24 or newer), fills in any missing local secret, stops early if `DATABASE_URL` is still the placeholder, then builds the same production bundles the Dockerfiles build (the Mastra output and Next's standalone server) and starts them as two background Node processes on `127.0.0.1`. It waits for each health endpoint and for sign-in, and ends by printing the URLs that answer; a failure prints that app's last log lines instead. A running app keeps serving the build it started with, so after a change `pnpm poc web` (or `agents`) rebuilds that app and replaces only its process. Process ids and logs are kept in `.precast/run/`, which git ignores. Precast builds **proof of concept first** — the smallest slice that runs, put in front of a human for feedback, before the build is hardened (see [CLAUDE.md §4.0](CLAUDE.md) and the reduced PoC test bar in §4.2.1). `pnpm verify:poc` is the matching fast check (typecheck only); the full `pnpm test` / `pnpm test:e2e` bar applies once the design is settled.

Two checks once it is up: `pnpm verify:poc` (typecheck) and `pnpm smoke:chat`, one chat turn through the running agents to the organisation's gateway and back.

Every web scaffold has searchable Fumadocs at `/docs`. Write public guides from the PRD, SRS,
design references and shipped code in `docs/public/`. Run `pnpm docs:generate`, commit the
outputs and use `pnpm pr:create` to open the PR with the docs check. Run `pnpm test:ui` and use the
browser review matrix for changed journeys. See [Public docs](docs/PUBLIC_DOCS.md) and
[Browser QA](docs/BROWSER_QA.md).

### 4. Put it on AgentBase

AgentBase clones the repository, builds `apps/agents`, hosts the container and lists each agent in the registry; nothing to operate. First the project has to be on GitHub:

```bash
pnpm verify                                                        # run before pushing
gh repo create <project-name> --private --source=. --remote=origin --push
```

Once, in Studio: a **Variables** namespace for the project with `DATABASE_URL` set in the Production environment (the hosted container does not read your `.env`), and, for a private repository, a GitHub App connection installed on it. Then one command does the rest:

```bash
pnpm agentbase:import --variables="<namespace>"
```

It opens AgentBase's sign-in in your browser, imports the repository, waits for the build, publishes each agent inside your organization and subscribes your Application to it. You sign in as yourself each time: AgentBase accepts an import from a person, never from the Application's secret, and nothing from `.env` is sent. The same steps by hand are **Agents → Import from Repo** in Studio, then subscribing your Application to the new listing. Finally switch the local web app to the hosted agents in `.env`:

```
PRECAST_LOCAL_AGENTS=0
```

and `pnpm poc` again (it now starts only the web app; `pnpm poc agents` still runs the local copy for Studio); the chat label changes from "direct A2A" to "via AgentBase proxy". A new commit is not deployed on its own: push, then run `pnpm agentbase:import` again (it builds the new version and makes no second copy), or select **Pull latest & redeploy** on the agent's page. Every step, including the "you host it" alternative, is in [docs/INTEGRATION_AGENTBASE.md](docs/INTEGRATION_AGENTBASE.md) §4.

Create a Variables namespace with selected values from your local `.env` using
`pnpm agentbase:import --create-variables="<namespace>" --variable-keys=DATABASE_URL`.
The command sends only the selected values to AgentBase Variables and prints the namespace name.
Then attach it to the import with `--variables="<namespace>"`.

Use `--list-variables` to find an existing namespace's ID and
`--update-variables=<id> --variable-keys=<KEY,KEY>` to update the selected keys.
Use `--github-setup="<app name>"` if there is no GitHub App connection, or
`--github-resume=<id>` to continue the browser approval.

Before importing a private GitHub repository, use `pnpm agentbase:import --github-installations`
and `--github-repos --github-installation=<id>` to choose a connection that can read it. For
an existing import, `--mcp-access` lists grants and pending approvals, `--deployments` shows
recent builds, and `--runtime=running` or `--runtime=stopped` controls the deployed agents.

The deployment receipt in `.precast/hosted-source.json` records the target and commit. Use
`--resume` to finish publication or subscription after the build, and `--deployments` before
an exact GitHub commit rollback. With Deploy on push off, pass
`--rollback=<previous-deployment-id> --expected-active=<current-deployment-id>`.

AgentBase DEV can manage the web app separately from its agents. See
[web app deployment](docs/INTEGRATION_AGENTBASE.md#deploy-the-web-app-on-agentbase-dev)
for scoped Variables, private previews, publication, logs, rollback and custom domains.
Precast v0.15.1 adds build cancellation, unpublish, and custom domain removal to the CLI.
**v0.15.3** adds hosted app inspection and rename, support for managing registered apps from a connected checkout without an origin, and Variables namespace IDs in setup output.
**v0.15.4** directs users to the managed app hostname when custom domains are paused.
**v0.15.5** adds opt-in deploy on push for hosted web apps on compatible AgentBase installations.

For a pushed production app release, add `--wait --promote` to `--web=deploy` to
follow the exact build and publish it once ready. For Preview, use `--wait` alone.
`pnpm agentbase:import --sign-out` clears saved sign-in for this checkout. Run
`pnpm connect --check` to see which wallet funds the Application when AgentBase supports
payer inspection, and run `pnpm agentbase:import --mcp-access` to check for tools that
still need behaviour configured.

For sign-in browser tests against a local preview, set `PRD_E2E_BASE_URL` to the same
`http://localhost:<port>` origin used by Better Auth. Install the browser first with
`pnpm -F @precast/web test:e2e:install`.

### 5. Update it

The template declares the Imported profile of the [AgentBase Agent Manifest](https://agentbase-docs-dev.917v.dev/developers/agent-manifest) in `agentbase.import.json`.

In Versa, the Scaffold Builder can create the same private record workspace from a confirmed conversational brief or a PDF PRD. A requested total follows the displayed records after filtering.

Precast v0.14.0 includes the hosted lifecycle commands above.
Precast v0.14.1 also provides offline command help with `pnpm agentbase:import --help`. For an existing project, preview
the release with `pnpm precast:update --ref=v0.14.0`. The new hosted operations require an
AgentBase environment with T-536 support.

Precast keeps improving after you scaffold from it. `precast.lock.json` records which release
this project came from, and `pnpm precast:update` pulls later improvements in — without any
shared git history, which `pnpm bootstrap` deliberately removes.

```bash
pnpm precast:version        # which Precast release this project derives from
pnpm precast:update         # check only — print the plan, write nothing
pnpm precast:update --apply # take the safe changes
```

It syncs the framework surface (`scripts/`, `.githooks/`, `templates/`, root
configs, `CLAUDE.md`) and leaves anything you've customized alone. Changes under `apps/` and
`packages/` are yours to port by hand — [docs/MIGRATIONS.md](docs/MIGRATIONS.md) says what
each release changed and what the sync can't do for you.

Scaffolded before this existed? Record a baseline once with
`pnpm precast:update --adopt --ref=v0.2.0`.

---

## When something fails

Every script ends a failure with one line after `❌` (or `✖`) that says what happened and what to do next: which command to run, or where in Studio to look. The full error is there when you ask for it with `PRECAST_DEBUG=1`. The plugin's skills quote that line and never answer with a stack trace.

---

## Working on the code

### Manual path

If you'd rather do it step by step:

```bash
pnpm rename my-project                 # rename placeholder only (pnpm rename ... --dry to preview)
git config core.hooksPath .githooks    # activate the doc-contract pre-commit hook
cp .env.example .env
pnpm install
pnpm build
pnpm dev                               # all apps, or: pnpm dev:agents / pnpm dev:web
```

The web app runs at `http://localhost:45001` and the Mastra agent API + Studio playground at `http://localhost:45000`. The placeholder example agent needs a model to converse (build/test work without one): models come from your organisation's AgentBase LLM gateway, so set `AGENTBASE_LLM_MODEL` (a slug from `agentbase.list_models`) plus the Application credentials (`AGENTBASE_URL`, `AGENTBASE_TOKEN_URL`, `AGENTBASE_CLIENT_ID`, `AGENTBASE_CLIENT_SECRET`) in `.env`, or answer the bootstrap prompt. No vendor API key is read anywhere; AgentBase holds the provider keys.

There is a **single `.env` at the repo root** — don't create per-app `.env` files. The dev/start scripts load it (via `dotenv-cli`), `pnpm poc` reads it and passes it to both apps, and production uses the real environment. Its variables are grouped by the app that reads them: **SHARED** (both apps), **AGENTS** (`apps/agents`) and **WEB** (`apps/web`), so you can see what each app needs when it is deployed on its own.

**Local logging.** Both dev terminals log through pino, keyed off `LOG_LEVEL` (agents via Mastra's logger, web via `apps/web/app/lib/logger.ts`). The default `info` shows info/warn/error; for the detailed firehose (every request + A2A/tool call) run the verbose variants — which force `LOG_LEVEL=debug` without editing `.env`:

```bash
pnpm dev:verbose          # all apps, verbose
pnpm dev:agents:verbose   # agents only
pnpm dev:web:verbose      # web only
```

In dev the output is pretty-printed and colorized; in production it's structured JSON. Set `LOG_LEVEL` (`fatal`→`trace`) in `.env` for finer control.

**Important:** the web app talks to Mastra agents **only over A2A** (JSON-RPC 2.0), always through its server-side `callAgent()` util — never Mastra's native REST, and never from client code. Calls go through the AgentBase proxy, with one development switch:

- `PRECAST_LOCAL_AGENTS` **unset or `0` (default)** → route A2A calls through **each agent's own AgentBase proxy URL**, discovered at runtime from the Application's subscriptions. Auth is a developer **Application** (OAuth2 `client_credentials`) — the app mints its own short-lived JWT from `AGENTBASE_CLIENT_ID`/`AGENTBASE_CLIENT_SECRET`/`AGENTBASE_TOKEN_URL`, never a pasted static token. Your Application must be **subscribed** to each agent's listing (even your own). If AgentBase is misconfigured, the call fails loudly with a fix-it message. A token request that fails (an unreachable `AGENTBASE_TOKEN_URL`, or a refused secret) shows "This app could not sign in to AgentBase." and logs the reason, with the network error and host when it could not connect; "This page cannot reach your agent on AgentBase yet." means the agent could not be found: `AGENTBASE_URL` is unset, or no subscription of the Application names it.
- `PRECAST_LOCAL_AGENTS=1` → call the **local agents app directly over A2A** at `POST $MASTRA_INTERNAL_URL/api/a2a/:agentId` with `Authorization: Bearer $AGENT_API_TOKEN`. For a project that is not yet imported; `.env.example` ships it set, and `pnpm poc` points `MASTRA_INTERNAL_URL` at the local agents port. (`ENABLE_AGENTBASE=0`, the pre-v0.10.0 spelling, is still read for one release.) While it is on, every page shows an amber **Local agents** notch at the top centre, so a local run is never mistaken for the AgentBase-hosted one. Through AgentBase the notch reads **[Development] AgentBase hosted agents** or **[Staging] AgentBase hosted agents**, following `PRECAST_ENV` (`development`, `staging` or `production`); production, or `PRECAST_ENV` unset, shows no notch.

See [docs/INTEGRATION_AGENTBASE.md](docs/INTEGRATION_AGENTBASE.md) for both flows.

Any **A2A client can also invoke the agents directly** (JSON-RPC 2.0) at `POST /api/a2a/:agentId` by sending `Authorization: Bearer <AGENT_API_TOKEN>` — the bearer must match the server's `AGENT_API_TOKEN` (routes are open when it's unset). The "route through AgentBase" rule above applies to the **web frontend**; external clients authenticate directly with the token.

**Interactive cards (A2UI).** An agent with the `show_card` tool can attach one card to a reply: a title, text, label and value fields, up to five buttons and a dropdown, sent as an A2UI v0.9.1 surface in the `raya.blocks.v1` catalog that Versa and AgentBase also use. The web app draws it under the reply with `@a2ui/react` on Astryx, and a press goes back to the agent as text on the same conversation. The example agent ships with cards on; see [docs/INTEGRATION_AGENTBASE.md](docs/INTEGRATION_AGENTBASE.md) §7.12.

**Models come from the organisation's AgentBase gateway.** No vendor key is held anywhere in a project. Locally an agent uses `AGENTBASE_LLM_MODEL` with the Application credentials in `.env` (`pnpm bootstrap --llm-provider=agentbase` collects them; `agentbase.list_models` is the catalogue). Once imported, an org admin sets the model per agent from Studio's "LLM configuration" card, and that choice wins; an imported agent with no model set fails at call time until one is chosen. See [docs/INTEGRATION_AGENTBASE.md](docs/INTEGRATION_AGENTBASE.md) §7.9.

Hosted image and video tools can use `agentBaseMediaFetch` to send signed run context to the AgentBase model gateway.

**Orchestrator crew.** Declare your agents in `apps/agents/src/mastra/crew.ts` (the single source of truth) via `defineCrew({ members: [...] })`. With two or more members you automatically get a `crew-orchestrator` — a single point of contact that routes to the right specialist **in-process** (Mastra Agent Network); each member still serves its own A2A card and is independently invocable, and a single-member project pays no orchestrator hop. On import, `agentbase.import.json`'s `orchestration` block (emitted by `pnpm emit:import-manifest`) lets AgentBase offer **full crew** (register every agent) or **orchestrator only** (register just the front door; members stay internal). See [docs/plans/orchestrator-crew-plan.md](docs/plans/orchestrator-crew-plan.md).

To move ports at any time, run `pnpm set-ports --mastra=45000 --web=45001` (either flag optional), or `pnpm set-ports --auto` to have a fresh free consecutive pair picked for you. Either way it rewrites `.env`, `.env.example`, config, pnpm scripts, the Dockerfiles, and the port-stating docs in one pass. `pnpm poc` starts the agents on `MASTRA_PORT` and the web app on `WEB_PORT`.

**Choosing which apps run:** `pnpm poc` follows `PRECAST_LOCAL_AGENTS`. With `1` (a project not yet imported) it runs both apps; with `0` (AgentBase hosts the agents) it runs only the web app, which then goes through the AgentBase proxy. `pnpm poc agents` starts the local agents either way, for Mastra Studio.

The `precast` placeholder spans the project name its database schemas are derived from, image tags, tsconfig path aliases, and env defaults (the `@precast/*` workspace scope stays as it is). Renaming rewrites only functional config — the docs keep describing the boilerplate. Afterwards, set your project's name and mission in [docs/PROGRESS.md](docs/PROGRESS.md) §1 and update this README's title.

### The Dockerfiles

AgentBase Web Hosting supplies the assigned HTTPS origin at runtime. Leave `BETTER_AUTH_URL` out of its Variables namespace.

To run only the web app in a container instead, `docker compose up --build` builds `apps/web/Dockerfile` from the root `docker-compose.yml` and serves it on the project's own `WEB_PORT` from the root `.env`, the same address `pnpm poc` uses, so `BETTER_AUTH_URL` already matches. Only the bind address changes inside the container. A container cannot reach the local agents app (which binds `127.0.0.1`), so chat in Compose needs the AgentBase-hosted agents (`PRECAST_LOCAL_AGENTS=0`).

`pnpm poc` never builds an image; the Dockerfiles are for AgentBase, which builds the agents image from `apps/agents/Dockerfile` when it imports the project, and for container packaging. Both are **multi-stage with `node:lts-alpine` as both the builder and the runtime base**: the current Node LTS (matching `.nvmrc`'s `lts/*`) across build and run. A test (`apps/web/test/docker-build.spec.ts`) keeps both stages on that tag.

**Redis and Postgres are remote**, never run on your computer: point the apps at your own **remote/managed** services by setting `DATABASE_URL` and `REDIS_URL` in the root `.env` (see [.env.example](.env.example)), or let `pnpm db:provision` create the database. `DATABASE_URL` is **always Postgres** (`postgres://` / `postgresql://`) — SQLite and file URLs are rejected at boot by `isPostgresUrl()` (`packages/shared/src/database.ts`), so nothing silently degrades to a throwaway local file (see [ADR-002](docs/ADRS.md)). Agent memory shares that database by default: `MASTRA_DB_URL` is optional and falls back to `DATABASE_URL`, with Mastra's tables in a schema named after the project (`<project>_agents`, override with `MASTRA_DB_SCHEMA`) and sign-in's in `<project>_auth`. **Sign-in** runs inside the web app (Better Auth, email and password); set `OIDC_ISSUER_URI`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` to also offer an organisation's own sign-in.

### Keeping dependencies current

```bash
pnpm deps:update            # bump within semver ranges, then build + test
pnpm deps:update --dry      # preview outdated packages
pnpm deps:update --latest   # bump to latest majors (review carefully)
```

---

## For coding agents: how to start here

If you are an agent picking up this repo, read in this exact order **before touching code**:

1. **[CLAUDE.md](CLAUDE.md)** — project brief + non-negotiable working rules. Claude Code loads this automatically; other tools should read it first.
2. **[docs/HANDOFF.md](docs/HANDOFF.md)** — the single-page continuity checkpoint: current state, the next task, and a copy-paste resume prompt. This is the _only_ doc required before starting.
3. **[docs/PROGRESS.md](docs/PROGRESS.md)** — long-form context memory + live task tracker.
4. Then consult the authoritative docs as needed: [SPEC.md](docs/SPEC.md) (structure), [TECH_STACK.md](docs/TECH_STACK.md) (versions/ports), [STYLE_GUIDE.md](docs/STYLE_GUIDE.md), [ADRS.md](docs/ADRS.md), [SCRIPTS.md](docs/SCRIPTS.md), [TEST_CASES.md](docs/TEST_CASES.md).

**The contract:** every meaningful change updates `PROGRESS.md`; every task closure updates `HANDOFF.md §1/§2/§4` — in the _same_ commit. The pre-commit hook enforces this. This is what lets any agent hand off to any other agent without losing context.

**Authority order** when docs disagree: tech-stack facts → `TECH_STACK.md`; structure/conventions → `SPEC.md`; working rules → `CLAUDE.md`.

---

## Documentation map

| File                                                   | Purpose                                 | Updated when                     |
| ------------------------------------------------------ | --------------------------------------- | -------------------------------- |
| [CLAUDE.md](CLAUDE.md)                                 | Project brief + non-negotiable rules    | On structural changes            |
| [docs/HANDOFF.md](docs/HANDOFF.md)                     | Single-page continuity checkpoint       | Every task closure               |
| [docs/PROGRESS.md](docs/PROGRESS.md)                   | Long-form context memory + task tracker | Every meaningful change          |
| [docs/TECH_STACK.md](docs/TECH_STACK.md)               | Pinned versions + tech inventory        | Every tech-stack change          |
| [docs/SPEC.md](docs/SPEC.md)                           | Canonical structure & conventions       | When structure changes           |
| [docs/ADRS.md](docs/ADRS.md)                           | Architectural decision records          | When a decision is made          |
| [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md)             | Code style + naming                     | When conventions change          |
| [docs/SCRIPTS.md](docs/SCRIPTS.md)                     | Operator cheatsheet for `pnpm` scripts  | When scripts change              |
| [docs/TEST_CASES.md](docs/TEST_CASES.md)               | Test catalog with traceability          | Every new build (tests + status) |
| [docs/MIGRATIONS.md](docs/MIGRATIONS.md)               | Precast release ledger + upgrade steps  | Every Precast release            |
| [docs/DESIGN_SYSTEM_APC.md](docs/DESIGN_SYSTEM_APC.md) | APC themes, tokens, re-import           | When the design source changes   |

---

## Repository structure

```
├── apps/               ← Deployable applications
│   ├── agents/         ← Mastra agents and their tools (Studio)
│   └── web/            ← Next.js web (App Router + Astryx)
├── packages/           ← Shared libraries
│   ├── shared/         ← Shared types, env parsing, utilities
│   └── a2ui/           ← Interactive cards: protocol, show_card, A2A parts
├── docs/               ← Authoritative documentation
├── scripts/            ← bootstrap, connect, provision-db, poc, precast-update, …
└── templates/          ← Boilerplate templates
```

---

## Common scripts

| Command              | Description                                                                  |
| -------------------- | ---------------------------------------------------------------------------- |
| `pnpm bootstrap`     | Rename + update deps + blank git repo on `develop` (new project)             |
| `pnpm connect`       | Prove and save the AgentBase Application and model (`--check` only verifies) |
| `pnpm db:provision`  | Create a Postgres database for this project and write `DATABASE_URL`         |
| `pnpm poc`           | Build both apps, start them on this computer, wait for health, print URLs    |
| `pnpm stop`          | Stop the apps `pnpm poc` started (`pnpm logs` shows what they wrote)         |
| `pnpm rename <name>` | Replace the `precast` placeholder with your project name                     |
| `pnpm deps:update`   | Update dependencies to latest compatible, then verify                        |
| `pnpm dev`           | Start all apps in dev mode                                                   |
| `pnpm build`         | Build all packages and apps                                                  |
| `pnpm test`          | Run all unit/integration tests                                               |
| `pnpm test:e2e`      | Run autonomous Playwright UI tests                                           |
| `pnpm lint`          | Lint all packages                                                            |
| `pnpm format`        | Format all files                                                             |

Full list: [docs/SCRIPTS.md](docs/SCRIPTS.md).

---

## Branches

- **`develop`** — default branch; integration state. A bootstrapped project starts here.
- Feature branches: `feat/<description>`, `fix/<description>`, `chore/<description>`.

### PRD product capabilities

A PDF PRD can request private records, team workspaces with owner/editor/viewer roles, and links between collections. Reminder and payment workflows are available as clearly labeled local test adapters: no email is delivered and no money is charged. Production providers remain a separate integration.

A generated assistant can also request its own Versa Computer browser access for exact named sites. Its import manifest proposes access only for that assistant; the owner still approves it in AgentBase. It inherits no scaffold-builder grant, browser credentials, shell access or permission to send messages. Use the Computer-enabled agent through Versa and complete sign-in, MFA or CAPTCHA yourself.

Chat supports A2A token streaming and stops an in-flight request when a new conversation is started.

### Composer agent-only pilot

For a LOCAL checkpoint of an existing agent, keep the same checkout and use the trusted
Precast CLI from the pinned template. From the agent checkout run
`node /path/to/precast/scripts/composer-handoff.mjs /path/to/binding.json <full-sha>`.
The binding comes from the operator outside the repository. A clean checkout must match
the exact organization, repository, branch and revision. Do not bootstrap over it or
import another agent. [Profile contract](docs/COMPOSER.md).
