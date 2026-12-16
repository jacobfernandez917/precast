# Keep the app documentation in sync

Every derived web app serves Fumadocs at `/docs`. Its search index and pages use only files
generated from `docs/public/`. This folder contains reviewed user-facing Markdown or MDX.
The app does not serve the project's PRD, SRS, UI/UX design notes or internal runbooks.

## Update docs for a code change

1. Read the available PRD, SRS, UI/UX references and the implementation diff. Use their
   product language, explain the shipped behavior, and cover prerequisites, key journeys,
   permissions, recovery and known limitations as applicable. When the sources disagree,
   verify the live behavior and record the mismatch privately.
2. Write or update the relevant guides in `docs/public/`. Remove scaffold-only content
   when the project replaces that screen. Keep secrets, customer data, private endpoint
   details and internal decision notes out of the public sources. Treat MDX as source code.
3. Run `pnpm docs:generate`. This copies approved content to the Fumadocs collection and
   records the fingerprints of reviewed references and user-facing code. Commit the public
   sources, generated collection and `docs/.site-sync.json` together. Use
   `pnpm docs:check` to detect stale output, deleted guides or changed inputs.
4. Run the browser tests for the changed journeys, including opening `/docs` and searching
   for the new content. Follow [Browser QA](BROWSER_QA.md).
5. Generate and check docs before opening a PR. Use `pnpm pr:create --base main --head <branch>`
   (add the normal GitHub CLI options). The command regenerates and checks docs first. If it
   reports uncommitted output, commit and push it before retrying. The git hooks also check
   public content on commit and check the reviewed snapshot before pushing release branches.

The generator fingerprints PRD, SRS, UI/UX and design-system references saved under `docs/`,
as well as app and agent source. If a reference lives outside the repo, read it during review
and summarize approved facts in `docs/public/`. Automated freshness checks detect input
changes. They rely on the author or reviewing assistant to verify the meaning and accuracy
of the published guide.
