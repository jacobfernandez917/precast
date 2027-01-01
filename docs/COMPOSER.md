# Open a Composer checkpoint

The LOCAL pilot uses one existing agent and a private Git remote.
For GitHub, sign in with the GitHub CLI and use the approved HTTPS clone URL for both
fetch and push. The handoff checks the private repository ID, full name and non-default
editor branch. Studio writes require a separately approved GitHub App installation. The agent-only
initializer in `scripts/composer-profile.mjs` produces a text agent, an independent text peer,
a layout, the exact runtime and a lock with no package dependencies. It has no web app.
Use the same Node version and trusted Precast checkout recorded in the lock.

1. Confirm the operator-supplied binding, including organization, agent, remote, repository
   ID, branch, definition path and pinned template. Run the handoff command in the README.
   If the branch moved or the checkout is dirty, keep the draft and compare in a clean clone.
2. In code, a read-only lookup can register the exported `lookup` descriptor in
   `agent.json` under `tools`. Write `tools/lookup.ts` with `lookupSource` using only public
   synthetic values. Leave `edges` unchanged until the builder connects it. Use
   `readProfile` from the trusted template for validation. Treat unrecognized code as
   read-only. Do not put credentials, grants or private instructions in Git.
3. Review and commit on the editor branch. Push without force, rerun the handoff command
   at the new SHA and give the builder that SHA. Only a pushed checkpoint is visible to
   the other editor. The normal Precast monorepo documentation hook remains in effect
   in full projects. The agent-only profile is separate and carries no generated website.
4. Composer may edit instructions, description, layout and ordered connections. A visual
   save never rewrites the lookup module, its registration or the runtime. A reviewed
   release remains a separate operation. Unsupported agents stay on their current runtime.
