# Development rules

1. Architect is a project encyclopedia, not an execution coordinator. Never introduce source apply, execution admission, test/build/publication gates, certification workflows or mandatory AI orchestration.
2. Start from README, current checkpoint and the relevant issue only. Retrieve additional context on demand. Do not reread all issues, comments, specs or history.
3. Deliver vertical, functional increments. Integrate working compatible increments into main in the same work cycle; do not keep main artificially behind. Use ordinary GitHub PR/CI as appropriate. Test the behavior being delivered, not a bespoke proof pipeline.
4. Checkpoints describe observable functionality; no administrative prerequisite to start work on another module. If an unrelated module fails, isolate its error.
5. Keep work notes short: what works, where, next concrete action, real blocker if any. No repeated reports, certificates or status inflation.
6. Reuse Workbench selectively, not its execution architecture. Do not copy private source into this public MIT repo without confirming release rights; never copy private data, secrets or machine configuration.
7. Rust for repository/index/search/semantic hot paths. Reuse Electron/React/TypeScript shell where practical. Do not rewrite functioning code solely for language uniformity.
8. Default to local-first, bounded reads, incremental indexes, cancellable background work, responsive UI, stable IDs and source provenance. Ordinary data validation and security remain essential; no execution gates.
9. Chat Coordinator tracks people/chats and handoffs, not authority to execute code. It must not be required for development.
10. Update only relevant records and documentation. No duplicate truth; link instead of copying. No personal data in public fixtures.

Work assignment: one current owner per work item when coordination is needed, independent of chat availability and delivery outcome. On handoff record current task, compact result and next step. Do not require a separate chat or coordinator ceremony for every commit.

For issue index and checkpoints see docs/ROADMAP.md. Context interface see docs/CONTEXT.md.
