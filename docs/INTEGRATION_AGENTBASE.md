# INTEGRATION_AGENTBASE.md — How Precast fits with AgentBase

## Build from Slack

1. Connect the imported Precast Scaffold Builder to Slack through AgentBase Studio. Use
   Precast v0.15.6 or later with the AgentBase Slack approval relay and the 917 Versa Slack build
   review route. The agent must have a Computer access proposal and be available in your Versa
   workspace. Link your Slack identity to the same account you use to sign in to Versa.
2. Ask the Builder to create a project in Slack and answer the setup questions in the same
   thread. Once the choices are ready, open the approval link and review the project settings
   and Computer permissions. If the project needs saved credentials or public preview access,
   the normal Computer setup and preview approvals still apply.
3. Approve the request. AgentBase queues a build using the saved choices and posts the result
   in the original Slack thread. A public preview is included only when the build verifies one.

PDF requirements can be supplied in a Versa conversation. If the approval or build fails,
check the request state and the Computer activity before asking for a retry.

## PRD attachments through Versa

Enable `PRECAST_PRD_BUILD_ENABLED=1` on the existing scaffold-builder deployment, alongside the service/preview gates. Attach a readable PDF and ask to build it. The builder reads the actual extracted source (no model paraphrase), retains its hash and conversation-scoped draft across replies, and uses explicit PRD preferences without asking them again. Partial or unreadable extraction blocks building. Only missing product/setup questions are asked, one at a time.

The supported initial app is a private record-management workspace: named collections, typed fields/choices, search and CRUD backed by managed Postgres, plus a product-specific conversational assistant. Unsupported required behaviors must be resolved as an explicit scope clarification. Saved Application, service, Computer and preview approvals remain necessary. The fixed product step runs before service setup and cannot overwrite a customized project. It writes `docs/PRD.md`, data/agent/design specs and a validated product brief; no arbitrary model-authored code or command is executed. The public app's sign-in and per-account SQL ownership checks remain server-enforced.

## Connected scaffolding

The builder collects project name, model, theme and database choices one at a time. Selecting
Gemini and managed Postgres enables `services: hannibal-gemini`; deferring either currently
defers both connections and the preview. The connected stage requires builder mode, `PRECAST_SERVICE_SETUP_ENABLED=1` and `PRECAST_SETUP_DATABASE_HOST`.
The member's Computer grant must explicitly approve `precast_project_setup` and the exact
AgentBase API/token HTTPS domains. The import proposal names the alias (T-341), so a fresh
import asks for it in the ordinary Computer access request; it carries the name only, never a
value, and nothing is approved until the member approves that request. Without a saved
credential bound to the alias, connected setup stops with `Configure project access` and
creates nothing.

Prepare a dedicated developer-owned project Application. Save a `static_bearer` credential
whose JSON value has exactly these string keys: `projectName`, `applicationId`, `clientId`,
`clientSecret`, `apiUrl`, `tokenUrl`, `modelSlug`, `modelId`, `modelListingId`, `modelOrg`,
`hannibalSlug`, `hannibalListingId`, `hannibalOrg`, `databaseHost`, `expiresAt`.
Use published pinned listings, HTTPS and an expiry within 24 hours. Restrict the credential
to this member and builder, then bind it to the alias. No vendor key or database admin secret.
Never place this JSON in chat or command arguments.

The fixed Node stage receives it on a leased secret descriptor, subscribes the project
Application, proves a Gemini completion and asks Hannibal once for a scoped database.
Credentials go into owner-only `.env`. An uncertain database request requires review; a
configured project reuses its database. A sealed receipt lets the hosted builder verify
trusted RDS TLS and `SELECT 1` before verification/build. Only public results reach the model.
Service setup alone keeps Computer egress HTTPS-only. Connected scaffolds then automatically
start the app with srv.us, subject to `PRECAST_PROJECT_PREVIEW_ENABLED=1`, the API preview gate
and the separate saved `precast_project_preview` approval for this project and owner. It binds
the exact relay, database endpoint and expiry. The user is never asked to select a tunnel.
Missing approval is a blocker, not a reason to fabricate a link. Each start gets a random build
id (`PRECAST_PREVIEW_BUILD`), which the app reports on `/api/health`; the hosted builder fetches
`<url>/api/health` from outside and hands the link over only when that id comes back with sign-in
ready (stage `preview-check`). Then it runs one happy path through the app itself (stage `app-check`): it signs up a throwaway account `precast-check-<12 hex>@example.invalid`, creates one record in the first PRD collection whose required fields it can fill, reads it back in a separate request, and deletes the record. The check account stays in the project database. A refused sign-up, create, read-back or delete stops the handover; a project with no PRD collections, or only collections that need a linked record, reports that no in-app check ran. The hosted builder therefore needs outbound HTTPS to `*.srv.us`. Explicit private builds may
set `preview: off`; deferred builds do not start an app or request preview secrets.

### Setup preflight and platform handoff

The connected scaffold order is now: existing operator/PRD/proof gates → resolve Computer
run → admission/control → **read-only setup preflight** → clone → bootstrap → optional PRD
upload/materialization → service setup/verification → verify → build → optional approved preview.
Previously the first credential/project comparison happened in `parseSetupGrant()` inside
`scripts/setup-services.mjs`, after clone, bootstrap and PRD writes. It still runs there as
defense in depth. Deferred builds keep clone/bootstrap/verify/build and request no descriptor.

`project-setup-preflight.ts` supplies a fixed `node -e` program through the existing governed
`command_run` action, with `cwd: Projects`; it needs no file in the new project. The proposal,
commit and execution retain the existing member provenance, signed request proofs, run, lease,
control epoch and argument digest. Credential-related metadata contains only the alias and
public purpose; the program source, exact project slug and service mode are public arguments.
AgentBase/Computer must authorize and inject the alias as `RAYA_SECRET_FD_PRECAST_PROJECT_SETUP`
(descriptor 3–6). The program reads at most 65,537 bytes, rejects payloads over 65,536 bytes,
checks the existing required string fields and allowed keys for the exact service mode, compares
the project slug byte for byte, and requires expiry in the next 24 hours. It emits only one
allowlisted status. It does not inspect global authentication files, write files, subscribe,
authenticate to a provider, provision a database, or make a service/network call.

The tool validates that status with zod and requires empty stderr. Unknown/malformed output,
unsupported commands, denied/pending approval, descriptor errors and transport failures stop
before clone. Raw error bodies and process output from this step are never returned to the model
or copied into the run completion summary. A blocked tool result carries `state: blocked`, a
bounded `code`, the unchanged `projectName`/`projectPath`, `projectCreated: false` (this attempt),
`nextAction: Configure project access`, and a fixed owner/operator instruction. A PRD refusal
does not upload or settle the draft. No automatic approval, retry, slug change, alias swap,
credential lookup, namespace rewrite or binding replacement is performed.

**Trust boundary and limits.** The descriptor contents are not an attestation of member/org/run
ownership. Those bindings remain the platform's responsibility; the preflight does not infer
them from model input or add invented identity fields to the credential. The existing database
namespace derivation and service validation are unchanged. `ready` means structurally matching,
unexpired setup input delivered by the trusted Computer, not authenticated provider access.
Full URL/listing/database target validation and a real credential/provider check remain in the
existing service stage. A syntactically valid but revoked/incorrect client secret cannot be
detected offline. A credential that expires or changes after preflight can still fail later;
this check is not an atomic reservation across the clone/bootstrap interval.

**Minimal AgentBase/Versa handoff.** This checkout establishes the descriptor/action contract and
Precast's structured tool result, but contains no project-access configuration primitive or
Versa action-card route. No new endpoint, deep link or interactive button is claimed here. Platform
owners need to confirm support for this fixed Node command and descriptor delivery on their
deployed Computer; unsupported policy fails closed. To support a trusted Configure project access
flow, AgentBase must resolve/check access server-side under the current verified org/member,
builder agent, run/lease/control epoch and exact requested project slug, preserving the approved
Application/listings and database namespace. It must distinguish missing, expired, wrong-kind,
mismatched and unauthorized bindings without returning credential contents. Configuration belongs
in an owner-approved secure surface, with no automatic replacement of an existing binding. Versa
must render the bounded blocker through its established approval/configuration mechanism once
that mechanism is defined, then retry only on explicit continuation with freshly checked access.
An atomic guarantee would also require pinning/revalidating the same credential version through
service setup. These capabilities and their wire contract must be supplied by the platform;
Precast must not invent them or mint approvals locally.

**Policy verification blocker.** The exact proposed command is `node -e <fixed program>
<exact-project-slug> <service-mode>`, in `Projects`, with only the approved setup alias,
30-second timeout and 128 MiB allowance. A generic `node` executable in the client type is not
proof that the governed Computer policy allows inline evaluation, the program length, that
working directory, that memory limit, or a secret descriptor on this command. The public-source
lookup at `jacobfernandez917/agentbase` returned a repository-ID redirect that the connector
could not follow; `jacobfernandez917/raya` was unavailable. No authoritative command-policy
source or deployed acceptance was obtained. Therefore **exact-command permission is unverified**,
not approved or known-denied. Synthetic allow/deny tests only establish Precast's behavior.

The smallest next platform task is to supply the canonical public policy source/revision and
test this exact argv/alias/cwd tuple against it. If inline evaluation is forbidden, do not
weaken the general policy or disguise the code as another command. Supply an explicitly
governed, fixed preflight helper in the trusted Computer runtime (or a server-side metadata check)
that is available before the new directory exists and returns only the bounded status. Its
actual invocation/schema must come from the platform; no speculative route/helper is called here.

### Failure preservation and conditional rollback

After a Computer run is admitted, failures now return `state: recovery_required`,
`code: scaffold_preserved`, the unchanged project path and failed stage, `creationOwnership:
unproven`, `rollback: not_attempted`, and `automaticRetry: false`. `filesystem: not_touched`
means no project command was attempted; `preserved_uninspected` means no cleanup was attempted,
not that the directory is known to exist or be unchanged. Once the service command is attempted,
`serviceEffects: review_required` stays set, even if the response is lost or a later local
step deterministically fails. Other attempts report `not_requested` for service setup only.
Raw process/provider error text does not enter this result or its completion summary.

**Own-folder Trash (AgentBase OD-414).** Before cloning, the attempt asks the Computer to create
`Projects/<name>` empty for it, under a claim derived from the attempt (`file_create` with
`directory: true` and `claim`). The Computer refuses when anything is already there, so the
attempt never clones into or cleans up a folder that existed before it: it stops with
`rollbackReason: project_folder_exists` and nothing touched. When a later step up to and including
the build fails, the attempt asks the Computer to move that folder to Trash with the same claim
(`file_trash` with `claim`). The Computer does so only while the folder is the one it created
(same inode), the member has not changed anything in it through their files, and nobody took over
the Computer since (a takeover makes the attempt's control stale). The result is then
`filesystem: moved_to_trash`, `rollback: moved_to_trash`, a `trashId`, and `nextAction: Restore
from Trash to review`; the member restores it from Trash. Otherwise the folder is kept with
`rollback: kept` and the reason (`folder_changed`, `ownership_unproven`, `cleanup_unavailable`).
A project that was built before the failure (preview, completion) is kept (`project_built`).
Precast counts a claim or a Trash only when the Computer answers `claimed: true`.

On a Computer image without claims (the daemon does not name the `claim` feature), the attempt
continues exactly as before: no claim, no cleanup, `rollbackReason:
conditional_rollback_unavailable`. Trash is reversible; nothing is deleted. Database objects and
service setup are never cleaned up: `serviceEffects: review_required` still asks for review.

If the platform lacks the needed conditional operation, the smallest safe extension is:

- An exclusive create operation that refuses every pre-existing destination and returns a
  server-issued receipt bound to the exact org/member/agent/run/attempt, parent directory identity,
  child identity and approved path. A reused action reply must not imply a new creation.
- A trustworthy tree generation covering nested files, metadata, symlinks and all writers,
  plus an execution fence proving every command for that attempt has settled. No receipt or
  untracked/concurrent writer means preservation.
- A single server-side compare-and-Trash operation, extending an existing reversible Trash
  mechanism only if supported: atomically verify the creation receipt, scope, identity, expected
  generation and settled state, then move to Trash without a check/delete race. Refused
  preconditions preserve; an uncertain response requires review rather than another mutation.
  Return a bounded outcome and a restore receipt only after a confirmed move.

The workflow must still preserve when external effects are uncertain. The extension requires an
approved platform contract and policy; no endpoint, schema name, filesystem delete/move command,
or claimed rollback success is fabricated by this implementation.

### Public preview options reviewed, 13 November 2026

| Option                                                                                          | Assessment for this application                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Wormhole](https://github.com/MuhammadHananAsghar/wormhole/blob/main/edge/src/tunnel.ts)        | The reviewed relay buffers HTTP responses and applies a 30-second timeout. Streaming chat and long agent calls need changes before using it.                                                                                                           |
| [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) | Free and no account required, but explicitly no SSE support.                                                                                                                                                                                           |
| [localhost.run](https://localhost.run/)                                                         | Free, no signup and temporary HTTPS addresses through SSH. Live application streaming remains untested here.                                                                                                                                           |
| [srv.us](https://github.com/xmit-dev/srv.us)                                                    | Free, no account and addresses derived from an SSH key. Its [relay code](https://github.com/xmit-dev/srv.us/blob/main/backend/main.go) copies byte streams directly, making it a candidate for a streaming preview; live validation is still required. |

This research did not replace the existing LOCAL exposure or install a tunnel on the Computer.
Any future Computer preview needs a separately approved tunnel command/destination and correct
public-origin sign-in settings. Expose the web interface only; agent calls stay behind AgentBase.

> **What this is.** A verified integration note describing how an agent built on the **Precast** boilerplate (Mastra API app) is registered and invoked on **AgentBase**. The compatibility claims here were confirmed by booting the Precast `example-agent`, fetching its live A2A card, and running that card through AgentBase's actual registration validator.

**Last Updated:** 2026-08-04
**Status:** Verified against Precast `apps/agents` (Mastra `@mastra/core@1.49`) and AgentBase `apps/api` (A2A registry + **SRCIMP repo import**). AgentBase can now **import this repo directly** — clone → build the Dockerfile → host the container → register the agent(s) — in addition to the original register-an-endpoint flow.

---

## 1. TL;DR

- **Yes — a Precast Mastra agent runs on AgentBase with no code changes.** There are now **two** ways in, both zero-code:
  - **Path A — Import from repo (recommended).** AgentBase clones this repo, builds `apps/agents/Dockerfile`, **hosts** the container, mints the inbound bearer, and registers the agent(s) it serves. The repo ships an **`agentbase.import.json`** manifest (see §4A / §5b) that makes it import-ready; a manifest-less repo still works via Precast-convention fallback.
  - **Path B — Connect an external agent (manual).** You deploy the Mastra app yourself and use Studio's **Connect Agent** flow with the card URL. The underlying registration API remains available to Studio (see §4C).
- The two systems speak the **same protocol family**: **A2A 0.3.x, JSON-RPC 2.0 over HTTP**. Mastra ships it natively (`@a2a-js/sdk@0.3.13`); AgentBase's registry is built around it.
- AgentBase already carries a **Mastra-shaped compatibility shim** in its card validator — it explicitly names A2A 0.3.0 (Mastra's dialect) as the case it normalizes.
- Both paths are Studio flows: **Import from Repo** for Path A and **Connect Agent** for Path B. Either way, **no Precast code changes**.
- **Telemetry reaches AgentBase on both paths.** A hosted agent reports traces, metrics and logs to AgentBase's governed endpoint with nothing to set; an external one needs two variables and a key issued in Studio (§4C step 6, §7.13).

---

## 2. The two sides

### 2.1 Precast — produces the agent

Precast's `apps/agents` is a **Mastra** app. A running instance exposes (default port **45000**, `MASTRA_PORT`):

| Purpose                    | Endpoint                                          | Protocol                                         |
| -------------------------- | ------------------------------------------------- | ------------------------------------------------ |
| A2A agent card (discovery) | `GET /api/.well-known/:agentId/agent-card.json`   | A2A 0.3.0 card JSON                              |
| A2A invocation             | `POST /api/a2a/:agentId`                          | JSON-RPC 2.0 over HTTP                           |
| Mastra-native invocation   | `POST /api/agents/:agentId/generate` \| `/stream` | Mastra REST (not used by the web app — A2A only) |
| Agent listing              | `GET /api/agents`                                 | Mastra-native JSON                               |
| Studio playground          | `/`                                               | Browser UI                                       |

Key facts:

- **Agents** are defined in `apps/agents/src/mastra/index.ts` and identified by `id` (e.g. `example-agent`).
- **Skills = tools.** Each Mastra tool becomes one A2A skill in the card (tag `"tool"`). An agent with no tools still registers (AgentBase synthesizes a fallback `chat` skill).
- **Card advertises the auth scheme when enabled.** With `AGENT_API_TOKEN` unset, the agent is public and the card declares no security schemes. When it's set, the boilerplate's server middleware augments the card (Mastra owns the `.well-known` route and offers no hook) to declare a standard bearer scheme — typed with `@a2a-js/sdk` — so discovery is truthful: `securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } }` + `security: [{ bearerAuth: [] }]`. (Enforced/advertised by the built server; `mastra dev` runs open.)
- **Direct A2A access with a bearer token.** Any A2A client (JSON-RPC 2.0) can invoke the agents directly at `POST /api/a2a/:agentId` by sending `Authorization: Bearer <token>`, where the token **must match the server's `AGENT_API_TOKEN`**. When `AGENT_API_TOKEN` is set, `/api/a2a/*` and `/api/agents/*` reject any request without that exact bearer (401); when unset, they are open (local dev). AgentBase is one such client — it injects the token when proxying (§7) — but external clients can call the agents directly with the same token. Studio (`/`) and card discovery stay open regardless.
- Card is emitted in **A2A 0.3.0 shape**: top-level `url`, `additionalInterfaces`, `capabilities`, `defaultInputModes` / `defaultOutputModes`, `skills`.

### 2.2 AgentBase — registry + proxy, and (now) host for imported agents

AgentBase is an A2A registry + zero-trust proxy. An "Agent" is an A2A-defined registry entry (identity + endpoint + capabilities + skills), distinct from any auth subject. It relates to an agent's runtime in one of two ways:

- **EXTERNAL (Path B):** AgentBase registers an external agent _endpoint_ you host, and proxies calls to it. It does not run your code.
- **IMPORTED (Path A, new):** AgentBase **hosts** the agent — it clones the repo, builds the Dockerfile, runs the container on its own network + tunnel, and registers the agent(s) that container serves. The direct container URL is AgentBase-internal; callers only ever reach it through the proxy.

Common to both:

- **Invoke at runtime:** `POST /a2a` — AgentBase validates the caller, resolves the target agent + skill, injects the agent's declared credential, **strips the inbound caller auth (zero-trust)**, forwards to the agent's service endpoint, streams the response back, and writes an audit record.
- Registration/sync is gated by the A2A card schema `a2aAgentCardSchema` (in `@agentbase/mcp`), with a normalizer in `apps/api/src/sync/a2a/agentCard.validator.ts`.
- **Import pipeline** (IMPORTED): `apps/api/src/source-imports/` — a VCS-provider abstraction (GitHub App + generic HTTPS git) acquires the source; the composed deployer builds + hosts it; synchronized skills are `APPROVED` by default while preserving any existing status on later sync.

---

## 3. Why they fit — the protocol match

```
        PRECAST (Mastra app, :45000)                 AGENTBASE (registry + proxy, :8028)
        ┌───────────────────────────┐               ┌────────────────────────────────────┐
        │ Agent (example-agent)      │               │  POST /agents  (register)            │
        │                            │  card URL     │    ├─ fetch card                     │
        │ GET /api/.well-known/      │◀──────────────┤    ├─ validateAgentCard()            │
        │   :id/agent-card.json      │               │    │    └─ normalize A2A 0.3.0 shim   │
        │                            │               │    ├─ derive serviceEndpointUrl      │
        │ POST /api/a2a/:id          │◀──────────────┤    └─ materialize skills (APPROVED)  │
        │   (JSON-RPC 2.0)           │  proxied call │                                      │
        └───────────────────────────┘  POST /a2a ──▶│  inject cred · strip inbound · audit │
                                                     └────────────────────────────────────┘
```

Contract-by-contract:

| Contract point      | Precast Mastra emits                                              | AgentBase requires                        | Fit                    |
| ------------------- | ----------------------------------------------------------------- | ----------------------------------------- | ---------------------- |
| Wire protocol       | A2A 0.3.0, JSON-RPC 2.0 / HTTP                                    | A2A card + `/a2a` proxy                   | ✅ native              |
| Agent card location | `GET /api/.well-known/:id/agent-card.json`                        | any `agentCardUrl`, or inline `agentCard` | ✅                     |
| Card shape          | top-level `url`, `additionalInterfaces`, no `supportedInterfaces` | `supportedInterfaces[]` (earlier draft)   | ✅ via normalizer shim |
| Service endpoint    | `POST /api/a2a/:id` (in card `url`)                               | `serviceEndpointUrl` derived from card    | ✅ auto-derived        |
| Skills              | 1 per tool, tag `"tool"`                                          | ≥1 skill w/ ≥1 tag (else synthesized)     | ✅                     |
| Auth                | None (default)                                                    | `declaredAuthScheme: None` supported      | ✅                     |

**The shim that makes it seamless:** AgentBase's `normalizeAgentCard()` maps the Mastra/A2A-0.3.0 card (top-level `url` + `additionalInterfaces`, no `supportedInterfaces`) into the internal `supportedInterfaces[]` shape, and synthesizes a `chat` skill if the card declares none. Its own code comment names Mastra 0.3.0 as the target case.

---

## 4. How to publish a Precast agent on AgentBase

Two paths. **A is recommended** (AgentBase hosts it for you, straight from the repo); **B** is the original manual flow (you host, AgentBase proxies).

### 4A. Import from repo (recommended — AgentBase hosts it)

No deploy, no `POST /agents`, no reachable URL to stand up — AgentBase does it all from the repo.

1. **Push this repo** to a git host (GitHub, or any HTTPS git remote).
2. In AgentBase Studio → **Agents → Import from Repo**:
   - **GitHub:** add a GitHub App connection from the UI via GitHub's App Manifest flow — on your **personal account** or an **organization** (you own the App; multiple connections supported) — install it on the repo, then pick the repo.
   - **Any git URL:** paste the HTTPS clone URL; for a private repo attach a **VCS Deploy Token** credential.
   - Attach **Variables namespaces** (see §4B), choose an **environment** (Development / Staging / Production or a custom one, from the attached namespaces; default Production), and set a branch/tag.
3. AgentBase reads **`agentbase.import.json`** (§5b), clones the repo, builds `apps/agents/Dockerfile` (repo root as build context), **hosts** the container, injects the chosen environment's values, mints a random inbound bearer into `AGENT_API_TOKEN`, and registers each Mastra agent the container serves. Newly discovered skills are **`APPROVED`** by default; review them before publishing.
4. **Updates are org-initiated** — new commits are _not_ auto-deployed. On the imported agent's edit page, **Pull latest & redeploy** re-clones the ref, rebuilds, redeploys, and rotates the inbound token; **Redeploy in environment** switches which environment's values back the live agent. (Webhook auto-deploy is deliberately out of scope for now.)

The repo needs no changes to be import-ready — Precast ships the manifest and a Dockerfile that already match the contract.

#### From the terminal instead: `pnpm agentbase:import`

The same import without opening the Studio import pages. It calls AgentBase's own MCP tools (`agentbase.import_agent`, `agentbase.get_agent_import`, `agentbase.set_agent_model`, `agentbase.publish_agent`, `agentbase.subscribe`), so it can do only what your role can do in Studio.

```bash
pnpm agentbase:import --variables="<namespace>"   # first import
pnpm agentbase:import                             # later: build the new version
pnpm agentbase:import --status                    # where the import stands; changes nothing
```

- **You sign in as yourself, each time.** The command opens AgentBase's sign-in page in the browser (PKCE on `http://localhost:33418/callback`, no secret). AgentBase refuses these tools to an Application token, so the client secret in `.env` cannot import or publish. The token stays in the process and is not written anywhere.
- **No value from `.env` is sent.** The values in `requiredEnv` stay in a Variables namespace made in Studio (§4B); `--variables` attaches it by name. Several namespaces are separated with commas.
- **It builds what is pushed.** With uncommitted or unpushed changes it stops and says so. The branch you are on is the ref unless `--ref` names another.
- **A second run is a new version**, not a second copy: the same repository and environment rebuilds the existing import. `--model=<slug>` on a later run changes the model.
- **Publishing stays inside your organization.** Each agent is published organization-only and the Application from `pnpm connect` is subscribed to it (`--application=<slug>` names another). If subscribers would share something of yours, the command stops with the list and exit code 2; run it again with `--acknowledge-sharing` once you agree. A public listing with a price is still made in Studio.
- **Keep an agent Only me and connect your app.** Pass `--scope=private --application=<slug>`. Precast waits for the creator-only listing, subscribes the selected developer-owned Application, then checks that access is active. The signed-in person must be the agent creator and own the selected Application. For an existing Only me import use `--resume --subscribe-private --application=<slug>` to connect it without rebuilding. Use `--no-publish` only when you want to stop after the build without subscribing.
- **Still done in Studio:** the Variables namespace and its values, and the source connection for a private repository.
- Other flags: `--org=<slug>` when you belong to several organizations, `--environment=<name>` (default Production), `--scope=organization` (default private to you), `--name=`, `--no-publish`, `--no-open`.

Telemetry needs nothing either. At deploy AgentBase injects the `OTEL_*` settings (endpoint, a managed key valid for 90 days, `http/protobuf`, `OTEL_SERVICE_NAME=agent-<agentId>` and the `agentbase.*` resource attributes), and the agent's traces, metrics and logs appear on its **Telemetry** page in Studio (§7.13).

#### Deploy the web app on AgentBase DEV

After pushing the project and connecting its GitHub installation, use
`pnpm agentbase:import --web=create --web-name=<name> --github-installation=<id>`.
Keep the returned app ID, find it with `--web=list`, or copy it from Studio. Once
registered, manage an app from any connected Precast checkout, including one without
a Git remote. Rename it with `--web=rename --web-id=<app-id> --web-name=<name>`.

Create separate runtime Variables namespaces for
Preview and Production. Leave `BETTER_AUTH_URL` out of AgentBase Variables. AgentBase
already injects the managed HTTPS origin at container start as `BETTER_AUTH_URL`
for Production and private previews, including on LOCAL. Precast also accepts
`AGENTBASE_WEB_URL` when the explicit value is unset. Existing projects can remove their
manual namespace value after upgrading and verifying sign-in. Select only the names the web app needs and pass
`--web-runtime-vars --variable-env-file=<local-runtime-file>` to the existing
`--create-variables` command. Use the namespace ID printed by that command.
Inspect the stored repository at the branch, tag, or SHA you want, then pass its
returned commit to deploy. Omit `--ref` to inspect the registered repository’s
default branch.

```bash
pnpm agentbase:import --web=inspect --web-id=<app-id> --ref=<branch-or-tag>
pnpm agentbase:import --web=deploy --web-id=<app-id> --web-release=<new-uuid> \
  --expect-commit=<full-sha> --environment=Preview --web-variable-groups=<namespace-id>
pnpm agentbase:import --web=status --web-id=<app-id>
pnpm agentbase:import --web=preview --web-id=<app-id> --web-release=<release-id>
```

Use the preview pass in your browser. Build a separate Production release with
its own Variables before making a revision public. To publish it, run
`--web=promote` with the app and release IDs and the app's current
`--web-version`. Use `--web=rollback` with a previously published release
and the current version to restore it. `--web=logs` reads build output by
default. Add `--web-log-kind=runtime` for runtime output.

Cancel a queued or running build with `--web=cancel --web-id=<id>
--web-release=<release-id>`. Check status first so that you cancel the intended release.
To take the public route offline, read the app's current version with `--web=status`,
then run `--web=unpublish --web-id=<id> --web-version=<current-version>`.
If the publication changed, review status again before choosing to retry.
Unpublishing preserves the releases and publication history.

### Deploy the web app on push

With GitHub App push events enabled, configure a branch, environment, and scoped
Variables. Preview builds stay private. Production builds publish after readiness
checks. A newer manual publication takes priority over the automatic release.

```bash
pnpm agentbase:import --web=enable-deploy-on-push --web-id=<app-id> --ref=<branch> \
  --environment=Preview --web-variable-groups=<namespace-id>
pnpm agentbase:import --web=status --web-id=<app-id>
pnpm agentbase:import --web=disable-deploy-on-push --web-id=<app-id>
```

AgentBase checks the branch's required runtime Variables before saving deploy on push.
If the build worker refuses a submission, check its status and retry with a new release ID.
Check the declared readiness endpoint and runtime logs when publication or rollback fails.

Use `publicUrl` printed by `--web=status` or `--web=deploy --promote` after publishing.
The same output lists `/api/auth/callback/google` and `/api/auth/callback/microsoft`
to register with their providers when enabled. Set the corresponding client ID and
secret as runtime Variables. Existing generic OIDC uses its own callback.
The `/api/ready` endpoint returns HTTP 503 with `missing-url` or `invalid-url` if the
server cannot resolve its address. DEV uses
`agentbase-apps.dynv6.net` and LOCAL uses `agentbase-apps.localhost`. Custom domain
setup and routing are paused by default.

When app status reports `customDomainsEnabled: true`, register a custom hostname using `--web=add-domain --web-id=<id>
--web-hostname=<hostname>`. Add the returned ownership TXT record and check it
using `--web=verify-domain`. Install the certificate validation CNAME from
that response, then verify again. Use the returned target for the final DNS
record once TLS is active.
Use `--web=remove-domain --web-id=<id> --web-hostname=<hostname>` to detach a custom
hostname. The app's managed address and other custom domains are unaffected.
AgentBase currently supplies the managed address to the app even when a custom
hostname is attached. Automatic auth-origin changes on custom-domain verification or removal
are not available.

#### Package the web app for an operator deployment

The `webApp` entry in `agentbase.import.json` describes the separate Next.js target.
Inspect the target on AgentBase with
`pnpm agentbase:import --web-target --github-installation=<id> --ref=<commit-or-branch>`.
It returns the commit and runtime variable names through your GitHub connection.
From a clean project with a committed web target, a platform operator with registry access
can package one revision:

```bash
pnpm --silent package:web --commit="$(git rev-parse HEAD)" --repository="<registry>/<repository>" > web-release.json
```

The build uses the files in that commit and records the image digest. Put the release
record outside the project or leave it untracked. The host injects web runtime
secrets separately from the agents. `/api/ready` returns HTTP 200 after sign-in
initialization succeeds, while `/api/health` stays available for diagnostics.
This operator handoff is separate from `pnpm agentbase:import`.

### 4B. Environment variables (Variables → namespaces → environments)

Imported agents get their env from AgentBase **Variables** (Studio → **Variables**), organised as **namespace → environment → variable**:

- A **namespace** (e.g. `Slack Daily Digest`) is a reusable, org-scoped set you attach to an agent at import time (or later).
- Each namespace declares its own **environments** — **Development, Staging, Production** by default, plus any **custom** ones (e.g. `qa`).
- A **variable**'s value is set **per environment** — `DATABASE_URL` in Development and `DATABASE_URL` in Staging are independent values.

An import runs in a **chosen environment** and gets only that environment's values; the agent's active environment (the one backing the live/registry agent) is set at import and switchable with **Redeploy in environment**. Values are encrypted at rest and injected at **build** (`--build-arg`) and/or **runtime** (container env) per each var's scope. Reserved names AgentBase controls — `AGENT_API_TOKEN`, `PORT`, `MASTRA_PORT`, `MASTRA_HOST` — are rejected. You can bulk-load a namespace's environment by pasting or uploading a **`.env`** file in the Variables editor. This is the AgentBase-side home for what your local `.env` holds — keep committing `.env.example` (documentation), never real `.env` values.

### 4C. Connect an external agent (manual — you host, AgentBase proxies)

#### Step 1 — Deploy the Mastra app reachably

The card's `url` must be reachable by AgentBase's proxy. For real cross-service use, terminate TLS in front so the card advertises an `https://` endpoint. (The schema accepts `http` URLs, so local wiring works, but production should be HTTPS.)

#### Step 2 — Register the agent

In Studio, open **Agents → Connect Agent** and provide the Agent Card URL. Inline card JSON is available as a fallback. Studio submits the equivalent registration payload:

```jsonc
// URL-first (recommended)
{
  "name": "My Agent",
  "version": "1.0",
  "agentCardUrl": "https://<host>/api/.well-known/my-agent/agent-card.json",
  "declaredAuthScheme": "None", // set to match the agent's real auth
}
```

Required: `name`, `version`, and **one of** `agentCardUrl` / `agentCard`. `serviceEndpointUrl` is optional — AgentBase derives it from the card's `url`.

#### Step 3 — AgentBase syncs the card

On create, AgentBase's sync service fetches the card, runs `validateAgentCard` (with the 0.3.0 normalizer), stores the derived `serviceEndpointUrl`, and materializes the agent's **skills**.

#### Step 4 — Review skills

Newly synchronized skills land as **`APPROVED`**. Review the imported surface and suspend or change the status of any skill that should not be invocable. Later synchronization preserves existing status and deprecates skills that disappear from the Agent Card.

#### Step 5 — Invoke via the proxy

Callers hit `POST /a2a` on AgentBase (with a slug + skill id). AgentBase injects the declared credential, strips the caller's inbound auth, and forwards a JSON-RPC request to the Mastra `POST /api/a2a/:id` endpoint.

#### Step 6 — Report telemetry to AgentBase

On the agent's page in Studio, open **Telemetry** and **issue a key** (valid 1 to 90 days). The key is write-only and bound to this organisation, this agent and one environment. Then set two variables wherever the agents run:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://<agentbase-api>/telemetry/otlp
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<key>
```

Restart the agents; the container's log says `[otel] exporting traces, metrics, logs to <host>`. Issue a new key before the old one expires: an expired or wrong key shows up once in the agents' log as `telemetry_credential_required` (HTTP 401), and the agents keep serving. Over plain HTTP the endpoint is refused outside AgentBase's local environment.

---

## 5. Verification evidence

Confirmed on 2026-07-07 by running the real card through AgentBase's real validator:

```
VALID ✅ — precast Mastra card passes AgentBase a2aAgentCardSchema
→ serviceEndpointUrl (derived): http://<host>/api/a2a/example-agent
→ protocolBinding: JSONRPC
→ skills: exampleTool [tool]
```

The live Precast `example-agent` card (abridged):

```jsonc
{
  "name": "example-agent",
  "url": "http://<host>/api/a2a/example-agent",
  "provider": { "organization": "Mastra", "url": "https://mastra.ai" },
  "version": "1.0",
  "protocolVersion": "0.3.0",
  "capabilities": { "streaming": true, "pushNotifications": true },
  "defaultInputModes": ["text/plain"],
  "defaultOutputModes": ["text/plain"],
  "skills": [{ "id": "exampleTool", "name": "exampleTool", "tags": ["tool"], "description": "…" }],
}
```

---

## 5b. The import contract (`agentbase.import.json`)

Precast declares the Imported profile of the v1 [AgentBase Agent Manifest](https://agentbase-docs-dev.917v.dev/developers/agent-manifest) in `agentbase.import.json`. Validate it with `agentbase.validate_agent_manifest` using personal sign-in to AgentBase Core MCP. Then verify the build, readiness, discovery, and an authenticated A2A invocation in the target environment.

Path A (§4A) reads a manifest at the **repo root**. Precast ships one:

```jsonc
{
  "dockerfile": "apps/agents/Dockerfile", // built with the repo ROOT as context
  "port": 45000, // the container's listen port
  "authEnv": "AGENT_API_TOKEN", // env var AgentBase mints the inbound bearer into
  "requiredEnv": ["DATABASE_URL"], // must be settled before build (derived; see below)
  // "agents": [...] intentionally omitted — see below
}
```

What a repo must satisfy to import cleanly (provider-independent):

1. **A Dockerfile** buildable with the **repo root** as build context (Precast's
   `apps/agents/Dockerfile` already is — it needs the pnpm workspace root).
2. The built container **serves A2A 0.3.x** per agent on `port`: card at
   `GET /api/.well-known/<id>/agent-card.json`, JSON-RPC at `POST /api/a2a/<id>`.
3. It honors a **bearer-auth env var** (`authEnv`): when set, `/api/a2a/*` requires
   that bearer. AgentBase mints the value per import and injects it — you never
   commit it. (Precast's `agentAuthMiddleware` already does exactly this with
   `AGENT_API_TOKEN`.)

**`agents` is intentionally omitted.** AgentBase discovers the hosted agents
post-boot via `GET /api/agents`, so the manifest never goes stale when you replace
the placeholder agents in `apps/agents/src/mastra/index.ts`. Pin an explicit
`agents: [{ id, name }]` list only if you want fixed display names.

**`requiredEnv` — settle env before build.** These are the env var **names** (no
values) that must have a value in the selected AgentBase namespace/environment
**before** AgentBase builds; if any is missing, the import is refused with
`import_env_unsettled` (listing the missing names + environment) rather than
crashing the container at boot. The list is **derived** from the zod env schema
in `packages/shared/src/env.ts` (a var is required iff it has no default and
isn't optional), minus AgentBase-managed names — run `pnpm emit:import-manifest`
after changing the schema; the **WEB-005** test guards that the committed manifest
matches. Don't hand-edit `requiredEnv`.

**Fallback:** a repo with **no** `agentbase.import.json` still imports via
Precast conventions (Dockerfile discovered at `./Dockerfile` then
`apps/agents/Dockerfile`, port 45000, `AGENT_API_TOKEN`, post-boot agent
discovery). Shipping the manifest just makes the contract explicit.

---

## 6. Caveats (not blockers)

- **Path A hosts; Path B you host.** Under import (Path A) AgentBase builds + runs the container and reachability is its problem. Under Path B the card's `url` must be reachable by AgentBase (production wants TLS); the boilerplate serves plain `http://0.0.0.0:45000`.
- **Skills are only as good as your tools.** Mastra maps each tool → one A2A skill. Define meaningful tools; the placeholder exposes only `exampleTool`.
- **New skills start `APPROVED`** on both paths. Governance still requires reviewing the synchronized surface before publication; later sync preserves existing status and deprecates missing skills.
- **Updates are org-initiated** (Path A). New commits are not auto-deployed; use **Pull latest & redeploy** on the imported agent's edit page. Webhook auto-deploy is out of scope for now.
- **Auth.** Locally `pnpm bootstrap` and `pnpm poc` put a random `AGENT_API_TOKEN` in `.env`; on import AgentBase mints + injects its own for you. For Path B, register with the matching `declaredAuthScheme` + a `credentialRef`. AgentBase supports `Bearer`, `ApiKey`, `Basic`, `None`, `OAuth2ClientCredentials`; plain `OAuth2` and `mTLS` currently return `501` in the proxy.

---

## 7. Next ↔ Mastra wiring

Precast ships a **Next.js** app (`apps/web`) that talks to Mastra agents **only through its server-side route handler / `callAgent()` util** — client code never calls Mastra. Calls go through the AgentBase proxy; the development switch `PRECAST_LOCAL_AGENTS=1` calls the local agents app directly before the project is imported. (`ENABLE_AGENTBASE=0`, the pre-v0.10.0 spelling, is read for one release.)

```
PRECAST_LOCAL_AGENTS unset or 0  (through AgentBase, the default)
┌─────────┐  POST /api/a2a/:id   ┌──────────────┐  POST <per-agent proxy URL>  ┌──────────┐
│  Next   │ ────────────────────▶│  AgentBase   │  the plain A2A envelope      │  Mastra  │
│ (React) │  (route handler)     │  (proxy)     │  Bearer <Application JWT>    │ (agents) │
└─────────┘                      └──────────────┘                             └──────────┘
                                        │ mints its own JWT via                 ▲
                                        │ client_credentials, then       injects
                                        │ injects the agent's declared   AGENT_API_TOKEN
                                        ▼ credential
                              Keycloak /realms/agentbase/protocol/openid-connect/token
                              (grant_type=client_credentials, AGENTBASE_CLIENT_ID/_SECRET)

PRECAST_LOCAL_AGENTS=1  (local agents, development before the first import)
┌─────────┐  POST /api/a2a/:id   ┌──────────────────────────────────────────────────┐
│  Next   │ ────────────────────▶│ Mastra  POST $MASTRA_INTERNAL_URL/api/a2a/:id     │
│ (React) │  (route handler)     │ A2A message/send · Bearer AGENT_API_TOKEN         │
└─────────┘                      └──────────────────────────────────────────────────┘
```

### 7.1 Routing

| Layer                           | Route                                        | Description                                                       |
| ------------------------------- | -------------------------------------------- | ----------------------------------------------------------------- |
| **Client component**            | `POST /api/a2a/:agentId`                     | Client sends message → route handler                              |
| **Next.js route handler**       | `POST /api/a2a/:agentId`                     | Validates input, calls `callAgent()`, returns a normalized reply  |
| **Server util**                 | `callAgent()`                                | Branches on `PRECAST_LOCAL_AGENTS` (see below)                    |
| **Through AgentBase** (default) | `POST $AGENTBASE_AGENT_URL_<AGENT_ID>`       | The plain A2A `message/send` envelope; `Bearer <Application JWT>` |
| **Local agents** (`=1`)         | `POST $MASTRA_INTERNAL_URL/api/a2a/:agentId` | A2A `message/send`; `Bearer AGENT_API_TOKEN`                      |

`callAgent()` returns a normalized `{ ok, text, error?, via, raw }`. Both modes actually send the **same request body** and share the same response shape: AgentBase's per-agent proxy takes the plain A2A `message/send` envelope as-is (org + agent are already encoded in the URL, so there's no wrapper object) and **relays Mastra's real A2A response verbatim** — `buildA2aMessageEnvelope()` in `a2a-client.ts` is shared by both modes. **Guard rail:** if AgentBase mode is active but the target agent's `AGENTBASE_AGENT_URL_<AGENT_ID>` isn't set, or the Application credentials (`AGENTBASE_CLIENT_ID`/`_SECRET`/`AGENTBASE_TOKEN_URL`) aren't fully set, `callAgent()` returns a clear error reply instead of a broken request.

> **Multi-agent routing.** AgentBase assigns **each imported agent its own registry row** with its own `slug` (always `<derived-name>-<random8>`, **never** the same as your Mastra `agentId`) — and its own full **proxy URL**: `https://<host>/proxy/a2a/<orgSlug>/<agentSlug>`. Copy that "Invocation Endpoint" straight from the agent's listing page in AgentBase Studio into **one env var per agent**: `AGENTBASE_AGENT_URL_<AGENT_ID>` (uppercase, non-alphanumeric → `_`; e.g. `example-agent` → `AGENTBASE_AGENT_URL_EXAMPLE_AGENT`). No skill id to resolve or track — this endpoint routes purely by the org+agent in the URL path; skill selection is the agent's own job once the message arrives. Registering more agents on the Mastra instance (`agents: { … }` in `apps/agents/src/mastra/index.ts`) is all the API-side work — each one auto-serves its own card at `/api/.well-known/:id/agent-card.json` and gets discovered/registered on import (§4A); add one `AGENTBASE_AGENT_URL_*` line per agent once you know its listing URL.

### 7.2 Files

- `apps/web/app/lib/a2a-client.ts` — `callAgent()` util; branches on `PRECAST_LOCAL_AGENTS` (proxy vs local), reads the target agent's full proxy URL from `AGENTBASE_AGENT_URL_<AGENT_ID>`, and normalizes the reply
- `apps/web/app/lib/agentbase-auth.ts` — mints + caches the Application's OAuth2 `client_credentials` access token (RS256 JWT, ~30 min TTL, auto-refreshed)
- `apps/web/app/api/a2a/[agentId]/route.ts` — Next.js route handler exposed to the frontend
- `apps/web/app/AgentChat.tsx` — client component with an agent chat input (shows which transport handled the reply)
- Env: `PRECAST_LOCAL_AGENTS` (development switch), `MASTRA_INTERNAL_URL` (local base), `AGENTBASE_CLIENT_ID`/`AGENTBASE_CLIENT_SECRET`/`AGENTBASE_TOKEN_URL` (Application auth) + `AGENTBASE_AGENT_URL_<AGENT_ID>` per agent (proxy), `AGENT_API_TOKEN` (Mastra bearer)

### 7.3 Configuration

```bash
# .env (or environment)
AGENTBASE_CLIENT_ID=
AGENTBASE_CLIENT_SECRET=
AGENTBASE_TOKEN_URL=https://keycloak.example.com/realms/agentbase/protocol/openid-connect/token
AGENTBASE_AGENT_URL_EXAMPLE_AGENT=https://agentbase.example.com/proxy/a2a/your-org/example-agent-a1b2c3d4
```

### 7.4 Usage from a client component

```typescript
const res = await fetch('/api/a2a/example-agent', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ text: 'Hello, agent!' }),
});
const data = await res.json();
```

### 7.5 Auth flow

Mastra protects its A2A/agent routes with a static bearer (`AGENT_API_TOKEN`) — enforced when set, open when unset (local dev). Studio (`/`) and card discovery stay open. The token that reaches Mastra depends on the mode:

**Through AgentBase (the default):** the web app is a **developer Application** on AgentBase — an OAuth2 `client_credentials` client, not a static-token holder.

```
Next server (a2a-client.ts)
  ↓  POST $AGENTBASE_TOKEN_URL  (grant_type=client_credentials, AGENTBASE_CLIENT_ID/_SECRET)
Keycloak (AgentBase's realm)  →  RS256 JWT, ~30 min TTL  (cached + auto-refreshed in-memory)
  ↓
Next server → POST $AGENTBASE_AGENT_URL_<AGENT_ID>   (the plain A2A envelope)
  ↓  Authorization: Bearer <minted JWT>
AgentBase proxy
  ↓  (checks the Application is SUBSCRIBED to that agent's listing, then
  ↓   validates caller, strips inbound auth, injects the agent's declared credential)
Mastra agent → POST /api/a2a/:agentId  (verifies Bearer <AGENT_API_TOKEN>)
```

**Local agents (`PRECAST_LOCAL_AGENTS=1`, development only):**

```
Next route handler → POST $MASTRA_INTERNAL_URL/api/a2a/:agentId
  ↓  (sends Authorization: Bearer <AGENT_API_TOKEN>)
Mastra agent  (verifies Bearer <AGENT_API_TOKEN>)
```

| Mode   | Token the web app sends                         | Reaches Mastra as                   |
| ------ | ----------------------------------------------- | ----------------------------------- |
| Proxy  | Application JWT it minted itself (to AgentBase) | AgentBase injects `AGENT_API_TOKEN` |
| Direct | `AGENT_API_TOKEN` (straight to Mastra)          | `AGENT_API_TOKEN`                   |

**Key points:**

- **Set up once, in AgentBase Studio:** create a developer **Application**; copy its `clientId`/`clientSecret`/`tokenUrl` (the secret is shown once) into `.env`. **Subscribe that Application to each agent's registry listing** — this is required even to call your _own_ imported agent; there's no same-org exemption.
- The web app **mints its own token** on demand (`agentbase-auth.ts`) and caches it in memory per server process, refreshing ~30s before expiry. **Never** paste a copied/static JWT into `.env` — it would go stale in ~30 minutes.
- In **proxy** mode the web app never knows `AGENT_API_TOKEN` — AgentBase strips inbound auth (zero-trust) and injects the agent's declared credential.
- In **direct** mode the web app holds `AGENT_API_TOKEN` and sends it as the bearer itself.
- When `AGENT_API_TOKEN` is unset in the Mastra environment, auth is off (open for local dev).

### 7.6 Configuration

```bash
# .env (or environment) — Mastra side
AGENT_API_TOKEN=your-secret-token

# .env (or environment) — Next side
PRECAST_LOCAL_AGENTS=0                            # 1 = call the local agents app directly (development); also whether pnpm poc runs it
MASTRA_INTERNAL_URL=http://localhost:45000         # where the local agents app answers
AGENTBASE_CLIENT_ID=your-application-client-id    # from AgentBase Studio → Applications
AGENTBASE_CLIENT_SECRET=your-application-secret   # shown once at creation/rotation
AGENTBASE_TOKEN_URL=https://keycloak.example.com/realms/agentbase/protocol/openid-connect/token
AGENTBASE_AGENT_URL_EXAMPLE_AGENT=https://agentbase.example.com/proxy/a2a/your-org/example-agent-a1b2c3d4
```

### 7.7 Design rule

> **The web app talks to agents only over A2A, only through `callAgent()`.** `apps/web` interacts with Mastra agents **exclusively via the A2A protocol** (JSON-RPC 2.0) — with or without AgentBase — and always through the server-side `callAgent()` util (never from client code). `callAgent()` is the single switch point: by default it proxies through AgentBase as a developer Application (OAuth2 `client_credentials` JWT, each agent's own `AGENTBASE_AGENT_URL_<AGENT_ID>`, audit + zero-trust forwarding); the development switch `PRECAST_LOCAL_AGENTS=1` calls the local agents app directly at `POST /api/a2a/:id` (A2A `message/send`) with the `AGENT_API_TOKEN` bearer, for a project not yet imported. The web app must **never** use Mastra's non-A2A surfaces — native REST (`POST /api/agents/:id/generate` | `/stream`), agent listing (`GET /api/agents`), or Studio. This is enforced by `apps/web/test/a2a-only.spec.ts` (fails the build on any non-A2A agent route in web source).

### 7.8 Related: Mastra → AgentBase registration

The second integration axis — registering the Mastra agent itself on AgentBase so it's discoverable and invocable — is independent of the Next wiring and follows the flow in §4.

### 7.9 Org-admin LLM configuration for imported agents

This is a **third, separate integration axis** from §7 (which covers Next ↔ Mastra) — it's about **which model each imported Mastra agent itself calls**, and who controls that choice.

**The rule:** the model always comes from the organisation's AgentBase gateway. _Locally_ an agent uses the account-level `AGENTBASE_LLM_MODEL` with the Application credentials in `.env` (`pnpm bootstrap --llm-provider=agentbase`); _on AgentBase_ the org admin's per-agent choice from Studio's "LLM configuration" card is injected and wins. No vendor key is read anywhere since v0.10.0.

1. Import the repo (§4A). AgentBase always injects `AGENTBASE_HOSTED=1` into the container. On the **first** deploy no model can be set yet (see the one-deploy lag below) — the container still boots and its agents are discoverable, but _calling_ an unconfigured agent returns a clear error telling you to set its model in Studio (it never falls back to an env key on AgentBase).
2. In Studio, open the agent → **LLM configuration** → pick one of the org's already-onboarded models (from the **Models** page — that's where the org's own provider key lives) → **Save**.
3. **Redeploy** ("Pull latest & redeploy"). AgentBase mints this agent a fresh service Application and injects its gateway env into the container (reserved, never read from this repo's `.env`/Variables):

   ```
   AGENTBASE_HOSTED=1                          marks the container AgentBase-hosted (always)
   AGENTBASE_LLM_BASE_URL                      shared gateway base URL
   AGENTBASE_LLM_MODEL_<AGENT_ID>              "<provider>/<model>", admin-chosen
   AGENTBASE_LLM_TOKEN_URL                     shared Keycloak token endpoint
   AGENTBASE_LLM_CLIENT_ID_<AGENT_ID>          this agent's own service Application
   AGENTBASE_LLM_CLIENT_SECRET_<AGENT_ID>
   ```

   `<AGENT_ID>` is the agent's own Mastra `id` (uppercased/underscored — same convention as `AGENTBASE_AGENT_URL_<AGENT_ID>` in §7), since one container can host several agents, each with its own choice.

   **On the `LLM_` infix in the last three.** Those are _credentials_, and credentials are not LLM-specific — the very same Application token authenticates the MCP proxy (§7.10) and the A2A proxy (§7). Precast's canonical names therefore drop the infix:

   ```
   AGENTBASE_TOKEN_URL / AGENTBASE_CLIENT_ID[_<AGENT_ID>] / AGENTBASE_CLIENT_SECRET[_<AGENT_ID>]
   ```

   Those are what you write in `.env` and what `pnpm bootstrap` emits. The `AGENTBASE_LLM_*` credential forms above are still **read**, and must be: AgentBase injects them and this repo does not control the injector. Resolution order per setting is per-agent canonical → per-agent legacy → account canonical → account legacy, so an admin's Studio choice still outranks anything in a repo `.env`. Capability-specific _settings_ keep their infix — `AGENTBASE_LLM_BASE_URL`, `AGENTBASE_LLM_MODEL`, `AGENTBASE_MCP_BASE_URL` — because those genuinely differ per capability.

4. `apps/agents/src/mastra/lib/agentbase-model.ts`'s `resolveAgentModel(agentId)` implements the rule: the per-agent model injected on a hosted container wins, else the account-level `AGENTBASE_LLM_MODEL`, else a model that fails at call time naming what to set (Studio when hosted, `.env` locally). The gateway route is derived from `AGENTBASE_URL` and the model's subscription (`AGENTBASE_LLM_BASE_URL` overrides it).

**Note the one-deploy lag:** a brand-new agent's own Mastra `id` isn't knowable to AgentBase until its first container boots and gets probed (for manifest-less repos) — so gateway wiring only takes effect starting from the deploy _after_ the agent is first known to the registry, once an admin has configured it. This is why the fail-fast is at **call time**, not boot time: crashing at construction would stop the container from booting and deadlock that first discovery deploy. It's a one-time bootstrapping gap per agent, not an ongoing one.

**Who pays for the agent's model calls.** AgentBase charges a hosted agent's model use to the run
that made it. It names the run in a signed `x-agentbase-chain` header on each request it sends the
agent, and the auth middleware keeps it in the request context. `gatewayFetch` in
`agentbase-model.ts` sends it back with every gateway call (AGT-065). Without it the usage has
no payer: AgentBase holds it for review and refuses the agent's paid calls, image and video
included, with `402 billing_allocation_unresolved` until an AgentBase administrator resolves it
(AgentBase T-523). A run started in Studio, or through an Application of a member of the agent's
organization, is charged to that organization. A run of anyone else is held.

For custom image or video tools, use `agentBaseMediaFetch(agentId, target, path, init)` from
`agentbase-model.ts`. Pass the organization's registry slug as `target.organizationSlug` and
the model variant's slug as `target.modelSlug`. The helper builds the route on the configured
AgentBase gateway origin, adds the agent bearer and run context, and refuses redirects. It returns
the gateway response so callers can handle provider-specific bodies and errors.

---

### 7.10 Runtime MCP discovery for imported agents

The MCP counterpart to §7.9. An imported agent learns **which MCP servers it may call** at
runtime, rather than having their URLs hardcoded in this repo's `.env`.

AgentBase already proxies MCP: `POST /proxy/mcp/:org/:slug/mcp` sits behind the same
`PublicProxyGuard` as the LLM gateway, injects the upstream credential, and enforces the
subscription. The missing piece was discovery — knowing _which_ `:org/:slug` pairs this agent
is entitled to. Two surfaces answer that question and **neither works for a hosted agent**:
`/developer/subscriptions` needs a human Studio session, and AgentBase's native
`agentbase.list_subscriptions` MCP tool resolves the caller via `ownerDeveloperId` — which
the per-agent service applications minted for hosted containers do not have, so it returns
`developer_app_required`. Hence a dedicated endpoint for exactly that caller.

1. AgentBase injects **`AGENTBASE_MCP_BASE_URL`** into every hosted container —
   unconditionally, unlike the per-agent LLM vars. An agent with no subscriptions gets an
   empty list, which is a real answer rather than a missing variable.
2. The agent calls **`GET {AGENTBASE_MCP_BASE_URL}/subscriptions`** with the _same_ per-agent
   Application credentials minted for the LLM gateway — one guard, one credential, no second
   secret to manage.
3. The response carries only `{org, slug, title, scopes, url}`. **Never `baseUrl`, never
   `authConfig`.** The proxy is what enforces subscription, rate limits, metering and audit,
   so discovery must not hand out anything that could be used to bypass it.
4. `apps/agents/src/mastra/lib/agentbase-mcp.ts`'s `createAgentMcpToolset(agentId)` builds an
   `MCPClient` against those proxied endpoints and returns the namespaced toolset, **per caller
   identity**: the subject a turn acts for (§7.11), else the container's own identity. It uses
   `listToolsWithErrors()` and **throws** if any subscribed server fails to connect, so a
   partially-connected agent never presents as one that simply has fewer tools.

**A broken deploy still fails at BOOT.** `await toolset.preflight()` resolves the container's
own toolset at module load; a discovery failure or a broken server fails the deploy, loudly, in
the build/runtime logs. The agent's `tools` is then a function, so Mastra asks for the tools on
every turn (and for the A2A card, which has no caller and gets the container's toolset).

**"No account connected yet" clears without a restart.** A server answering
`401 mcp_server_authorization_required` is skipped with a warning for that identity and checked
again on a later turn (every 15 s while anything is pending); once someone clicks **Connect
account**, its tools appear on the next turn. A complete toolset is re-read after 10 minutes,
which also picks up new subscriptions. A failed re-check inside that window keeps the toolset it
has and logs the failure; past it, the failure reaches the turn. Off AgentBase
(`AGENTBASE_HOSTED` unset) the whole path is inert: `{}`, no network call, no throw.

**Each identity has its own client.** One user's connected account never serves another user's
turn: toolsets are keyed by subject, each client has its own id (so one identity's refresh never
disconnects another's) and is bound to its subject, and a bound client refuses to send a call
from a turn acting for someone else. At most 500 identities are kept; the least recently used
client is retired. `resolveAgentMcpTools(agentId)` remains for code that wants one resolution
now, with the original single-client behaviour.

---

### 7.11 Acting as the end user (OBO), and addressing a subscribed server

Two things a hosted agent needs that used to require a bespoke path in each project.

#### The end-user subject

AgentBase supports **end-user delegation**: a caller sends
`X-AgentBase-On-Behalf-Of: <subject>` and the platform resolves _that person's_ connected
account for a user-mode MCP server. Without forwarding it, every MCP call an agent makes runs
as the container's own identity — and a user-mode server answers
`401 mcp_server_authorization_required`, which reaches the operator as _"connect your account"_
for an account that is already connected.

The boilerplate now carries it end to end:

|               |                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Captured**  | `middleware/auth.ts` reads the header into an `AsyncLocalStorage` request context                                  |
| **Forwarded** | `lib/agentbase-mcp.ts` resolves tools for that subject and sends it on every call from that subject's client       |
| **Available** | `currentOnBehalfOf()` / `resolveOnBehalfOf()` from `lib/request-context.ts`, for a project's own MCP or HTTP calls |

Three properties are deliberate, and each is pinned by a test:

- **Header only — never a request body.** The header is trustworthy because AgentBase's proxy
  sets it, and only for an OBO-enabled Application against an agent it hosts. A body field is
  attacker-controlled; reading a subject from one would let any caller impersonate any user.
- **Sent only back to AgentBase.** The outbound wrapper compares _origins_ and returns early for
  anything else — a string prefix would accept `https://api.agentbase.example.com.evil.com`.
  An agent calling a third-party endpoint must not tell it who its user is.
- **Absent means absent.** No header → nothing is attached → behaviour is exactly as before.

Precedence when a project has its own source as well:
`explicit input > inbound header > project-specific source > none`.

```ts
import { resolveOnBehalfOf } from '../lib/request-context';

const subject = resolveOnBehalfOf({
  explicit: input.actAsUser, // a tool that was told whom to act for
  projectFallback: () => sessionUser(), // your own mapping, consulted last
});
```

The subject decides **which client** a turn uses, not just a header: `createAgentMcpToolset`
keeps one client per subject, bound to it, because one shared client would carry one MCP session
across every user. The access token is still minted per call, so it never expires under a
long-lived client.

#### Addressing a subscribed server without configuring it

`GET {AGENTBASE_MCP_BASE_URL}/subscriptions` already returns a ready-made address for every
attached server. That list drives the LLM toolset; `resolveSubscribedServer()` exposes it for a
**deterministic** call — invoking a specific tool yourself rather than letting the model choose:

```ts
const url = await resolveSubscribedServer(AGENT_ID, { slug: 'slack-mcp-2e688547' });
const url = await resolveSubscribedServer(AGENT_ID, { titleMatch: /slack/i });
```

No env var, and nothing to update when a server is renamed. It **fails loudly** on zero matches
(naming what _was_ subscribed) and refuses to choose on several — sending a user's data to the
wrong server is far worse than an error read once.

### 7.12 Interactive cards (A2UI)

An agent can attach one interactive card to a reply: a title, text, label and value fields, up to
five buttons and one dropdown. The card travels as an A2UI v0.9.1 surface in the catalog
`raya.blocks.v1`, the same vocabulary Versa renders and AgentBase's composed agents emit, so a
Precast agent's cards show in Versa with no AgentBase change.

Turn it on per agent:

```ts
import { cardTools, SHOW_CARD_INSTRUCTIONS } from '../tools/show-card';

export const myAgent = new Agent({
  instructions: `${myInstructions}\n\n${SHOW_CARD_INSTRUCTIONS}`,
  tools: { ...myTools, ...cardTools },
  // ...
});
```

The example agent ships with cards on. Remove both lines to answer in text only.

| Piece            | Where                    | What it does                                                                                                                                                        |
| ---------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `show_card` tool | `tools/show-card.ts`     | The model fills a flat card against a JSON Schema built from the catalog's limits. It never writes A2UI, so model text cannot decide what a person sees             |
| Card slot        | `lib/request-context.ts` | Holds the card for the current turn only; concurrent turns never see each other's                                                                                   |
| A2UI middleware  | `middleware/a2ui.ts`     | Appends the card to the A2A reply as one `application/a2ui+json` data part, in the form the caller's A2A version expects, and lists the extension on the agent card |
| Shared package   | `packages/a2ui/`         | The pinned catalog, the card format, and the A2A part helpers                                                                                                       |

A button press comes back to the agent as a text message with a JSON payload, either
`raya.interaction` from Versa or `a2ui.action` from other A2UI clients. Mastra fails a whole turn on
any `data` part, so the middleware turns a press with no text into text and drops every other data
part. AgentBase's proxy already strips data parts for imported agents; this covers the direct
transport too.

Current limits:

- Cards attach to `message/send` replies. A streamed reply (`message/stream`) and a non-blocking
  send whose answer arrives later go out as text, and the middleware logs the dropped card.
- A signed agent card is left as it is, so it does not list the extension.
- A caller that declares `a2uiClientCapabilities` without `raya.blocks.v1` or `versa.blocks.v1`
  gets no card. A caller that declares nothing gets it, since the text reply stands on its own.
  The two ids name the same catalog. Cards are always sent as `raya.blocks.v1`.

#### In the Precast web app

`apps/web` renders the cards under each reply. `callAgent()` sends the extension header and
`a2uiClientCapabilities` on every call and returns the attached messages as `AgentReply.a2ui`.
`app/a2ui/AgentCards.tsx` feeds them to `@a2ui/react`'s message processor, which validates each
component against the catalog in `app/a2ui/catalog.tsx` (the thirteen `raya.blocks.v1` components
on Astryx, so cards follow the APC theme) and drops what it does not name. The renderer loads
client-only with `next/dynamic`, because `@a2ui/react` extends `HTMLElement` at import.

A press posts `{ action }` to `/api/a2a/:agentId` on the same conversation, and the route turns it
into the `a2ui.action` text above, so direct and AgentBase transports behave the same. Two
rendering choices differ from Versa: `Embed` is drawn as a link rather than an iframe, and `Image`
is a plain `<img>` with `referrerPolicy="no-referrer"`, since the URL is agent-authored and on no
allowlist.

### 7.13 Telemetry: traces, metrics and logs to AgentBase

**What is sent.** The agents container exports three OTLP signals to `POST {AGENTBASE_API}/telemetry/otlp/v1/{traces|metrics|logs}`:

- **Traces.** The inbound A2A request (continuing the `traceparent` AgentBase's proxy sends), the crew's in-process hops, and every egress call (token mint, model gateway, MCP proxy), all in one trace.
- **Metrics,** read every 30 s: `process.memory.usage`, `v8js.memory.heap.used`, `process.cpu.utilization` by `cpu.mode`, and the HTTP server and client request durations.
- **Logs.** One `agent.request` record per A2A call (agent id, status, duration; INFO, WARN on 4xx, ERROR on 5xx) and one `agents.telemetry.started` at boot, each correlated to the active trace.

Liveness probes (`GET /api/agents`, which `pnpm poc` and AgentBase's readiness check call, and `/health`) are left out of traces and HTTP metrics.

**Configuration** is the standard OpenTelemetry environment and nothing else. The exporters read their own per-signal endpoint, headers and protocol (`OTEL_EXPORTER_OTLP_{TRACES,METRICS,LOGS}_*` over the unsuffixed ones), so the values AgentBase injects are used as given. `http/protobuf` is the default and `http/json` is honoured; `grpc` is not supported and disables that signal with a warning. `OTEL_SERVICE_NAME` and `OTEL_RESOURCE_ATTRIBUTES` flow onto every signal. `OTEL_<SIGNAL>_EXPORTER=none` turns one signal off and `OTEL_SDK_DISABLED=true` turns telemetry off entirely. With no endpoint nothing is exported and the trace context is still carried through.

| Hosting                       | What to set                                                                                                                                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Imported (AgentBase hosts it) | Nothing. AgentBase injects the endpoint, a managed key valid for 90 days, the protocol, `OTEL_SERVICE_NAME=agent-<agentId>` and `agentbase.org`, `agentbase.agent_id`, `deployment.environment.name`. |
| External (you host it)        | `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS`, with a key issued in Studio (§4C step 6).                                                                                             |
| Local development             | Nothing; context propagation only. Set the two variables to watch a local run on the Telemetry page.                                                                                                  |

**What never leaves the container.** Exported span attributes pass an allowlist: HTTP method, status and route, URLs with the query string cut, network peer, model id, token counts, agent id. Everything else is dropped, along with status messages and exception messages; an exception keeps only its type. This matters because Mastra bundles the AI SDK, which records `ai.prompt`, `ai.response.text` and `ai.toolCall.args` on its spans whenever a caller turns its telemetry on. Log records carry a fixed event name and allowlisted attributes, never message text. AgentBase redacts again before storing and drops log bodies, but the agent does not rely on that. Mastra's own usage analytics, which it would otherwise send to a third-party service from every server and every CLI run, are switched off (`MASTRA_TELEMETRY_DISABLED=1` in the runtime image and in the agents' `dev`, `build` and `start` scripts), so what leaves the container goes to AgentBase.

**Start order.** The production container runs `node --import ./telemetry.mjs index.mjs`: `telemetry.mjs` is built next to the Mastra bundle from `src/mastra/telemetry/preload.ts`, so the SDK, the W3C propagator and the http/fetch instrumentation are in place before the app graph loads. `mastra/index.ts` also calls `startAgentTelemetry()` (a no-op once started), which is what runs under `mastra dev`. It is a call, not a bare `import`, because Mastra's bundler tree-shakes with `treeshake: "smallest"` and dropped the side-effect import that Precast used before v0.10.2; built containers started no telemetry at all.

**Failure and shutdown.** A telemetry failure never stops the agents from serving; export problems are printed once each as `[otel] …`, with the key cut out, and a 401 says to issue a new key. The exporters retry 429 and 503 after `Retry-After`. On SIGTERM everything buffered is flushed within 5 s before the process exits; Mastra's own shutdown waits for it.

---

### 7.14 Handing work to another agent in a Versa team

In a Versa team with **Only explicit handoffs ask an agent** on, an `@mention` in an agent's reply
only names a teammate. To ask one to act, the reply carries a data part beside its text:

```json
{
  "kind": "data",
  "data": {
    "rayaHandoff": {
      "v": 1,
      "handoffs": [{ "to": "reviewer", "request": "Review the login fix in PR 42." }]
    }
  }
}
```

A model cannot write a data part, so Precast gives it a tool. Turn it on per agent:

```ts
import { handoffTools, HAND_OFF_INSTRUCTIONS } from '../tools/hand-off';

export const myAgent = new Agent({
  instructions: `${myInstructions}\n\n${HAND_OFF_INSTRUCTIONS}`,
  tools: { ...myTools, ...handoffTools },
  // ...
});
```

The example agent ships with it on. Remove both lines if the agent never works in a Versa team.

| Piece              | Where                    | What it does                                                                                                                 |
| ------------------ | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `hand_off` tool    | `tools/hand-off.ts`      | One call per teammate: its handle and the request it is sent. Says so when a teammate was already asked or the reply is full |
| Handoff slot       | `lib/request-context.ts` | Holds this turn's handoffs only, one per teammate, at most 5; concurrent turns never see each other's                        |
| Handoff middleware | `middleware/handoff.ts`  | Appends one `rayaHandoff` data part to the `message/send` reply, in the task's last artifact where Versa reads it            |
| Part format        | `lib/raya-handoff.ts`    | The input schema, Versa's limits, the part for either A2A version, and where it attaches                                     |

Versa decides everything else from its own records: who sent it, the team, thread and hop. Its
chain limits, its rule that a turn which read an attachment hands off to no one, and its live
membership check all still apply. A team with the setting off ignores the part, and Versa's prompt
tells the agent which way applies, so the tool's instructions follow the prompt: call `hand_off`
where it asks for a `rayaHandoff` part, write the `@handle` where it asks for that.

Current limits:

- Handoffs attach to `message/send` replies, which is how Versa calls agents. A streamed turn
  logs and drops them.
- Versa reads the 0.3 part shape (`kind: "data"`). On the A2A 1.0 wire the part has no `kind`.

### 7.15 Answering in Slack: mentions, threads and direct messages

Once a deployed agent is connected to Slack in AgentBase Studio (the agent's **Overview** →
**Connect Slack**, from the manifest Studio gives you), people reach it three ways: an
`@mention` in a channel, a reply in a thread the agent answered (no mention needed), or a direct
message to the app. AgentBase runs the agent over A2A as the person who wrote, with one `contextId`
per Slack thread, so memory follows the thread exactly as it follows a web conversation.

Each Slack turn carries where the person is, in the message metadata:

```json
{ "agentbase/channel": { "provider": "slack", "conversation": "dm" } }
```

`conversation` is `dm` for a direct message and `channel` for a channel thread. The auth middleware
reads it into the request context (`currentChannel()` in `lib/request-context.ts`), and every agent
here builds its instructions with `withChannelGuidance(...)` from `lib/channel.ts`. On a Slack turn
the agent is told to use Slack's formatting rather than Markdown, keep replies short, ask one
question at a time, and never rely on a card, which Slack cannot show. In a channel it is also told
that other people can read the thread. On the web nothing changes.

**When you add an agent**, wrap its instructions the same way:

```ts
instructions: withChannelGuidance('You are the …'),
```

The Scaffold Builder uses Slack-specific instructions to prepare choices and request
approval. The approved build runs on the person's Versa Computer. Slack passes no PDF
attachments, so setup continues from preferences supplied in the thread. See
[Build from Slack](#build-from-slack) for account linking and permissions.

The metadata is a formatting hint, never authority. It comes from the request body, so it must not
decide who the person is or what they may do; identity stays with the headers AgentBase sets
(§7.11).

## 8. Source references

**Precast**

- `apps/agents/src/mastra/index.ts` — Mastra instance + server config (host/port)
- `apps/agents/src/mastra/agents/example-agent.ts` — agent definition (`id`, tools)
- `apps/agents/src/mastra/lib/agentbase-model.ts` — `resolveAgentModel()` (§7.9: org-admin LLM config per imported agent, else fallback)
- `apps/agents/Dockerfile` — the image AgentBase builds on import (repo root as context); its CMD preloads `telemetry.mjs`
- `apps/agents/src/mastra/telemetry/otel.ts` — telemetry: OTLP exporters from `OTEL_*`, the attribute allowlist, metrics, log records, shutdown (§7.13); `preload.ts` is the container's first module
- `apps/agents/src/mastra/middleware/telemetry.ts` — one `agent.request` log record per A2A call
- `agentbase.import.json` — the import contract manifest (repo root; see §5b)
- A2A routes come from `@mastra/server` (`/api/a2a/:agentId`, `/api/.well-known/:agentId/agent-card.json`)

**AgentBase** (`/apps/api`)

- `src/agents/agents.dto.ts` — `createAgentSchema` (Path B registration payload)
- `src/agents/agents.service.ts` — `create()` → `a2aSyncService.syncAgent()`
- `src/sync/a2a/agentCard.validator.ts` — `validateAgentCard()` + `normalizeAgentCard()` (the A2A 0.3.0 shim)
- `src/sync/a2a/a2a-sync.service.ts` — fetch → validate → derive endpoint → materialize skills
- `src/source-imports/*` — Path A import: `vcs/` provider abstraction (GitHub App + generic git), `import-manifest.ts` (the `agentbase.import.json` reader + fallback), `source-imports.service.ts` (acquire → build/host → mint token → register)
- `src/env-groups/*` — Environments (reusable org-scoped env var groups injected at build/deploy)
- `packages/mcp/src/a2a/agentCard.schema.ts` — `a2aAgentCardSchema`
- `src/proxy/*` — `POST /a2a` invocation proxy (credential injection, zero-trust, audit)
- `src/agent-llm-config/*` — §7.9: `GET/PUT /agents/:id/llm-config` (org admin picks a model for an imported agent)
- `src/llm-gateway/llm-gateway.service.ts` `resolveTarget()` — resolves both COMPOSED (`agent_definitions`) and IMPORTED (`agent_llm_configs`) callers
- `src/source-imports/source-imports.service.ts` `injectLlmGatewayEnv()` — mints the per-agent service Application + injects its gateway env on (re)deploy

### Product assistants with Computer access

`apply-prd.mjs` writes a separate Computer-needs proposal when the approved blueprint includes `capabilities.computer`. It binds only `example-agent`, uses the General browser profile and exact declared domains, and requests approval for external browser actions. It removes the template builder's declaration from the derived project. Full-crew import keeps this assistant independently addressable. Importing a proposal never grants access: the owner selects their Computer, approves this agent's scope and grants access to signed-in sites when needed.

The browser tool runs under this agent's managed service identity and a verified Versa conversation. The web app's ordinary developer Application cannot substitute for it. It can open, inspect, click and scroll approved pages, hand sign-in/MFA/CAPTCHA to the owner, and finish the task. There are no shell, typing, mail-send or payment tools. Clicks still require owner approval: inspect the current page first and explain the intended click. Never click Send, Delete, Pay or similar consequential controls. Approval and execution use the same observed page state; after approval, `continue` resumes the recorded arguments. Browser content is untrusted data. A lost action response is checked by its recorded action ID instead of replaying the external effect. Terminal tasks release only their own durable receipt so the conversation can start another task.

To host multiple product assistants from the existing Precast repository, select `PRECAST_AGENT_MODE=project` in separate AgentBase environments and set the operator-owned `PRECAST_PRODUCT_BLUEPRINT_JSON` to a valid blueprint. Omit it to use the compiled product definition. This setting does not configure the web UI and cannot override scaffold-builder mode. When using the template directly, explicitly configure and approve the product agent's Computer scope in AgentBase; no builder grant applies to it.

Hosted product agents using Postgres with a private certificate authority can set `DATABASE_CA_PEM` in their AgentBase environment and use `sslmode=verify-full`. The certificate stays server-side; verification remains enabled. Agent memory removes the URL mode before passing explicit TLS options so node-postgres cannot discard the supplied trust material.

## Deployed agent compatibility

Changes to the AgentBase manifest, invocation headers, runtime variables, model
adapters, authentication, or billing can affect projects already deployed.
A template or skill update reaches new projects. Existing projects need their own
upgrade and agent deployments need to pick up the upgraded revision.

1. Identify affected project and deployment revisions, including any deployments
   pinned to a tag or commit. Record which agents each deployment serves.
2. Document the minimum compatible versions and the steps to update existing
   projects. Verify that the migration preserves agent IDs, Variables, integrations,
   permissions, and the expected payer.
3. Push the upgraded project and redeploy the existing import from the verified
   commit. When deploy on push is enabled, confirm that it activated that commit.
   Coordinate external deployments with their owners. Include an authorized review
   if changed agent capabilities invalidate an existing approval. Stage the rollout
   by environment and record a compatible rollback or forward recovery path.
4. Invoke the live agent through the same AgentBase caller path that depends on
   the change. Confirm the deployed revision, response, and changed behavior.
   For a model billing change, confirm payer attribution on the resulting usage.
   Track any affected deployment that still needs migration or verification.
