# Development rules

- Architect is a project encyclopedia. Never introduce source apply, execution admission, test/build/publication gates, certification workflows or mandatory AI orchestration.
- Read README, the relevant current issue and only the applicable spec section. Do not fetch every issue/comment/document. A handoff is a short result, next action, actual blocker (if any), and links to changed files; do not create a second handoff document.
- Deliver working vertical slices; integrate compatible increments into main in the same work cycle. Ordinary GitHub tests/CI build the application; Architect itself does not control code execution. No approval gates, separate qualification reports, bespoke proof pipelines, synthetic readiness states or mandatory sequential checkpoints.
- Checkpoints describe observable functionality. Work in parallel if independent. A failed component does not prevent other features from functioning or being integrated.
- Use one owner per work item when coordination is needed, not mandatory ceremony. Availability is distinct from delivery result. Chat Coordinator is informational; never required to develop.
- Reuse isolated Workbench code intended for public release; adapt algorithms, not legacy authority mechanisms. If release rights are unclear, independently implement the small feature instead of blocking the project. Keep user data, private code not intended for release, credentials, local roots and runner configuration out of this public repository, CI logs and artifacts.
- Rust owns repository/index/search/semantic hot paths and local data access. Electron/React/TypeScript owns presentation and a thin bridge. Avoid unnecessary processes, IPC layers or duplicate stores.
- One local source of truth for Architect records. External data is a read-only reference/cache. Preserve user edits, scope reads and writes to the project, expose provenance and uncertainty, support offline use.
- Bounded reads, incremental indexes, cancellable background work. No mandatory embeddings or external AI service. Data validation, authentication, backup and normal application security are not execution governance.
- Verify the user-visible feature on a real fixture or project as it lands, keep limitations truthful, fix actual defects. Do not introduce generic gates to prove unrelated functionality.

Development startup: work on #3 and the C1 slice now; #2 recovery happens within implementation. Start #7/#13's thin integration and #10/#11's minimal collaboration flow as soon as the shared record API exists. Roadmap: docs/ROADMAP.md.
