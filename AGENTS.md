# Development rules

- Architect is a project encyclopedia. Never introduce source apply, execution admission, test/build/publication gates, certification workflows or mandatory AI orchestration.
- Use the relevant [Architect skill](plugins/architect/skills/) for design, coordination, naming, communication, knowledge and implementation. Apply the fixed project-facing response formats; direct replies use the user's language. Do not load all skills at once. Skills guide work, never gate source execution.
- Read README, the relevant current issue and only the applicable spec section. Do not fetch every issue/comment/document. A handoff is a short result, next action, actual blocker (if any), and links to changed files; do not create a second handoff document.
- Deliver working vertical slices; integrate compatible increments into main in the same work cycle. Ordinary GitHub tests/CI build the application; Architect itself does not control code execution. No approval gates, separate qualification reports, bespoke proof pipelines, synthetic readiness states or mandatory sequential checkpoints.
- Checkpoints describe observable functionality. Work in parallel if independent. A failed component does not prevent other features from functioning or being integrated.
- Use one owner per work item when coordination is needed, not mandatory ceremony. Availability is distinct from delivery result. A coordination slot survives replacement of its conversation; do not replace Work IDs or historical authors. Chat Coordinator is informational; never required to develop.
- Reuse isolated Workbench code intended for public release; adapt algorithms, not legacy authority mechanisms. If release rights are unclear, independently implement the small feature instead of blocking the project. Keep user data, private code not intended for release, credentials, local roots and runner configuration out of this public repository, CI logs and artifacts.
- Rust owns repository/index/search/semantic hot paths and local data access. Electron/React/TypeScript owns presentation and a thin bridge. Avoid unnecessary processes, IPC layers or duplicate stores.
- One local source of truth for Architect records. External data is a read-only reference/cache. Preserve user edits, scope reads and writes to the project, expose provenance and uncertainty, support offline use. Index and cache are disposable; user records are not.
- Do not expose private project material by default to AI, CI or external endpoints. Project/record visibility and user-enabled integrations govern data disclosure, not permission to develop. Never infer that a chat can read everything merely because it can read one project.
- Bounded reads, incremental indexes, cancellable background work. No mandatory embeddings or external AI service. Data validation, authentication, backup and normal application security are not execution governance.
- Verify the user-visible feature on a real fixture or project as it lands, keep limitations truthful, fix actual defects. Do not introduce generic gates to prove unrelated functionality.

Development startup: read issue #1 for the current checkpoint, then only the relevant feature issue/spec. Continue usable increments without restarting completed foundations. Roadmap: docs/ROADMAP.md.

## Renderer UI contract

The recovered Workbench UI library at `apps/desktop/renderer/ui/index.ts` is the exclusive production renderer presentation API. Read `docs/UI-LIBRARY.md` before changing UI. No raw JSX DOM, local control implementations, alternate icon catalogue, private CSS imports, inline styles, visual overrides or prop-spread bypass in feature code. Compose the public components; missing variants belong to the shared library and explicit catalog. `npm run test:ui` scans every renderer source without a legacy baseline and tests prohibited patterns. Packaged smoke checks actual rendered controls and shared token propagation. These are normal source/functional tests, not Architect execution authorization.

## CI tiers (mandatory development policy)

- Ordinary pushes run only path-scoped fast checks: Rust core/MCP, renderer, or desktop host. Documentation/skills-only edits require no application CI. These independent workflows do not gate main.
- Desktop `integration` is an explicit manual workflow: use for cross-process/database/IPC/MCP changes and substantial functional batches, not each intermediate commit. It compiles the real unpacked Windows executable and exercises smoke without producing NSIS installers.
- Desktop `release` is manual or triggered by a `v*` tag: build installer, smoke packaged app, upload installer. Do not tag every commit. Desktop `diagnostics` is manual for benchmark and live GitHub transport checks. No extra publication gates.
- Never wait on unrelated slow checks before continuing independent development. Do not cancel deliberately started integration/release checks when main advances; pin the exact tested commit. Use targeted tests to verify the changed surface and report actual failures rather than rerunning the whole system indiscriminately.

- A deliberate edit of `.github/desktop-build-request.txt` can request the installer build when the GitHub client cannot dispatch workflows. Only this specific path triggers Desktop on a normal main push; ordinary code changes never do. Keep manual integration/diagnostics profiles available.

- Mandatory storage requirement: Architect must never choose AppData or an implicit user-profile application directory for runtime data. Configure all managed storage paths before Electron ready, persist the user's choice outside the installation tree, fail closed when unavailable, keep database migration non-destructive, and require explicit MCP configuration paths. No regression to a default AppData fallback.

- UI direction: minimal, modern, ordered. Full-height workspace pages, persistent navigation, one primary action per task, compact secondary actions, progressive disclosure and consistent typography. Preserve functionality and dirty-state guards; use central shared components only. A passing typecheck or UI contract is not evidence that a design looks good; review populated real screens and narrow-window layouts during meaningful integration cycles.

- UI/UX quality: use the automatic rapid browser diagnostics on renderer changes; run the independent UX Quality workflow on demand for significant UI work. Read the actual findings and screenshots, address evidenced defects, distinguish objective errors from heuristic review prompts, never equate a successful harness with zero UI defects. No per-commit installer or aesthetic gate.
