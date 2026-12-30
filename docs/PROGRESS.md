# PROGRESS.md — Context Memory

**Last Updated:** 2026-11-27
**Updated By:** Precast template
**Active Branch:** develop

This file is the derived project's progress template. Keep Precast maintainer history and internal execution reports in the separate maintainer workspace. Publication of internal reports requires explicit user approval.

Precast v0.14.0 adds commit-verified hosted deployment and recovery through AgentBase Core MCP.
Precast v0.14.1 adds offline help for the import CLI.
See the release ledger for upgrading from an earlier scaffold.

Hosted web app origin selection and sign-in readiness are documented in
[AgentBase integration](INTEGRATION_AGENTBASE.md#deploy-the-web-app-on-agentbase-dev).

The hosted Builder supports Slack setup and a signed-in Versa approval for the saved build.

The template now supports a credential-gated development preview inside Raya. Only one exact
approved HTTPS Raya origin can be added to the default AgentBase PROD Studio framing allowlist.
Connected scaffolds also preflight the approved setup descriptor before creating project files.

The baseline chat renders untrusted agent Markdown through Astryx and composes rich messages with
Tiptap. Editor documents are converted to Markdown text before A2A; no editor HTML is sent.

## 0. How to Use This File

T-342 adds product materialization for conversational briefs, private build selection, and filtered numeric totals shared with the PDF path.

Record the project's current decisions, blockers, coverage and next work. Never store credentials or personal data here. Read `HANDOFF.md` and any local maintainer instructions before editing.

## 1. Project Snapshot

Define the project name, mission, users and acceptance criteria before implementation.

## 2. Phase Plan

| Phase | Goal                                              | Status      |
| ----- | ------------------------------------------------- | ----------- |
| 1     | Define and verify the first working product slice | Not started |

## 3. Task Tracker (live)

- [ ] Define the product brief and acceptance criteria.
- [ ] Configure the approved model and Postgres connections.
- [ ] Review Astryx templates for the first web layout, then build and verify the first usable slice.
- [x] Add a read-only pre-clone setup binding check and typed access blocker.
- [x] Verify focused preflight/recovery suites, typecheck and lint with locked dependencies.
- [x] Preserve failed attempts with typed recovery instead of unproven rollback.
- [ ] Verify actual public platform policy and run full gates with subprocess/listener support.

## 4. Open Decisions

| ID  | Decision | Date | Rationale |
| --- | -------- | ---- | --------- |

## 5. Known Blockers

Record a concrete blocker and the action needed to resolve it when one is found.

Exact `node -e` policy acceptance is unverified: the public AgentBase source lookup redirects
beyond the connector's supported endpoint, and the Raya location is unavailable. The current
client exposes no conditional rollback contract. Do not claim live proof, successful rollback,
or general policy permission. Full gates encounter sandbox subprocess/listener restrictions;
platform configuration, atomic credential binding and conditional Trash remain documented handoffs.

## 6. Test Coverage

APP-038 covers private GitHub source discovery, first deployment with MCP selections, pending
approval, deployment history, start/stop, and explicit grant removal using a loopback MCP fixture.
The fixture also checks a write to the Variables API in the chosen organization, with local
values omitted from MCP traffic and CLI output.
The recovery checks also cover the GitHub consent form and resume, selected-key updates,
commit verification before publication, and active-deployment verification after rollback.

Use `TEST_CASES.md` for test contracts. Record the checks run for this project's changes and their actual results.

The scaffold baseline covers default frame denial, one or more exact approved Raya or Versa parents, unsafe-origin
rejection, setup persistence, production-build environment loading, and the existing PoC
verification suite.

Preflight/recovery focused coverage: 69 agent tests passed (including AGT-048–051), and 112
setup/hygiene web tests passed with one pre-existing skip. Typecheck and lint passed. The normal
`pnpm verify` gate was attempted: web tests reported six failures from subprocess/listener
restrictions; separate full agent tests reported four listener-related failures, 272 passing,
and 16 skipped. Shared/a2ui suites passed (38/34). No live credential, provider, database or
platform acceptance test was run. Synthetic VM/program success does not prove policy acceptance.

Card 389 (2026-12-07): `pnpm test` on develop had one agent failure, a stale `agent-mode.spec.ts`
expectation of no secret aliases after T-341. It now pins exactly `precast_project_setup`; agents
329/329, web 505 passed with 1 skip, typecheck clean.

Raya card 446 (2026-12-09): AGT-062 added (5 cases, 4 fail against the previous A2UI middleware).
Agents 341 passed with 1 skip; typecheck and lint clean on the changed files. Web was not touched.

AgentBase card 452 (2026-12-09): ORCH-MANIFEST-005/006 added; `orchestration-manifest.spec.ts`,
`crew.spec.ts` and web `import-manifest.spec.ts` pass (16), agents and web typecheck clean.

AgentBase card 453 (2026-12-09): WEB-057 added; web suite 566 passed, 1 skipped (51 files), web
typecheck clean.

AgentBase T-504 (2026-12-10): AGT-063 added; agents suite 357 passed, 1 skipped (37 files),
agents typecheck and lint clean. Not yet run against a live Slack turn.

AgentBase T-509 (2026-12-10): AGT-064 added; agents suite 360 passed, 1 skipped (37 files),
agents typecheck clean.

AgentBase T-515 (2026-12-10): APP-037 added (9 passed). `repo-hygiene.spec.ts` SMOKE-022 passes for
the new script; SMOKE-019 fails on develop before this change too
(`apps/agents/src/mastra/lib/app-check.spec.ts: precast`). AgentBase lab proof 16 of 16.

AgentBase T-523 (2026-12-10): AGT-065 added; agents suite 362 passed, 1 skipped (37 files),
agents typecheck and lint clean.

The web baseline also covers Tiptap-to-Markdown serialization, keyboard send/newline behavior,
semantic GFM rendering, safe external links and inert raw HTML in autonomous browser tests.

## 7. Environment State

Use the assigned app ports and approved remote services. Keep credentials in the private environment; publish no customer endpoints, account identifiers or preview reservations here.

`PRECAST_PREVIEW_FRAME_ANCESTOR` is generated only from the saved setup credential. Do not add it
manually or broaden it to a wildcard. Omitting it leaves only AgentBase PROD Studio in the framing allowlist.

## 8. Session Log

- **2026-12-15 · T-636** — Corrected hosted deployment feedback, preflight checks, and
  bootstrap rewriting of fixed protocol identifiers. Added an on-demand generated-project check.

Add the derived project's own entries as work proceeds. Precast maintainer sessions are recorded outside this template.

Template capability: connected setup now checks exact project access before clone; failures
preserve the PRD draft and return Configure project access. Later failures now return a typed
preservation/review result. Focused suites/typecheck/lint pass; full-gate and source-policy
blockers are recorded above without claiming platform acceptance.

Template capability: hosted media tools can use the AgentBase gateway helper to forward signed run context.

## 9. Cross-Tool Handoff Notes

Record what the next contributor needs to continue the project, without copying internal operational evidence into the template.

Obtain the actual public command policy and conditional Trash contract before claiming platform
support. Re-run the full `pnpm verify` gate where its synthetic subprocess/listener tests can run.
Preservation is implemented; rollback is deliberately unavailable without atomic ownership and
unchanged-generation proof.

## 10. Changelog

Record notable project milestones and user-approved releases.

- 2026-12-30: v0.16.0, approved by Jacob (ABP-727). Accepts the 917 Versa names beside the old ones, and
  messages people read now say 917 Versa. Agent instructions, tool descriptions and what agents send are
  unchanged. Public docs reviewed: they cover only the chat screens, which this release does not change.
