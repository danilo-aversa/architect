# Selective recovery from Workbench

Issue #2. Source inventory reviewed on 2026-12-08: Workbench main tree (1,143 entries, not truncated). This is a path-level inventory, not a dependency audit or claim that modules already work independently. Source repo is private/proprietary; this repo is public/MIT. Confirm authorization for the actual source and third-party rights before publishing selected legacy code; use independent implementation otherwise. Never transfer secrets, credentials, private project data, or runner configuration. No legacy source has been copied in this planning commit.

| Source area (Workbench relative paths) | Architect destination / strategy |
|---|---|
| apps/desktop/src/renderer, UI/styles, theme, repository picker | Desktop shell: salvage isolated presentation and navigation; reconstruct App and preload around simple API |
| apps/desktop/src/read/workspace-identity.ts, local-project-documents.ts; native/crates/workbench-store/src/workspace_schema | Workspace/project IDs and data model: selectively adapt, create fresh SQLite schema |
| native/crates/workbench-store/src/shared_knowledge_records; apps/desktop/src/library/knowledge.ts, documents.ts, MarkdownView.tsx, metadata.ts, types.ts | Knowledge/document storage and editor: isolate data/CRUD/presentation; omit held/proposal/task admission coupling |
| apps/desktop/src/read/repository.ts, repository-browser.ts, repository-port.ts; packages/execution-host/src/repository-read.mjs | Rust Repository: retain useful read algorithms and UX; rewrite I/O adapters around read-only scans, Git, watcher and index |
| apps/desktop/src/library/semantic-cross-file.ts, semantic-module-relationships.ts, semantic-named-links.ts, semantic-evidence.ts, static-language-evidence.ts, retrieval.ts | Rust Semantic: port reusable algorithms/data contracts; retain language adapters when justified; preserve ranges and provenance |
| apps/desktop/src/library/knowledge-window.ts, combined-context.ts, context-producer.ts, context-source-detail.ts | Context engine: adapt bounded retrieval; remove execution/session gates and task-evidence coupling |
| apps/desktop/src/map and renderer architecture views | Architecture: inspect useful graph presentation; existing WorkflowMap describes workflow, not necessarily software structure; adapt UI, build simple architecture graph |
| apps/desktop/src/office/conversations.ts, conversation-snapshot.ts, TaskConversationsPanel.tsx, CoordinationViews.tsx | Chat Coordinator: salvage conversation identity, presentation, handoff and rollover; new simple records; no operational Coordinator |
| packages/mcp-inbound, apps/desktop/src/office/mcp-connections.ts | MCP: reuse transport and connection concepts only; replace task/proposal endpoints with knowledge and register tools |
| packages/contracts/src/index.ts, packages/ai-assignment/src/connection-profiles.ts | Select only data contracts/profile concepts; create small independent API types |
| native/tools/workbench-read-host | Inspect narrow library/storage readers; do not import host authority, guardian, supervisor or execution protocol as a whole |

## Exclude
Operational coordinator, Lab, Studio preparation, Source Apply, Delivery, candidate/execution host, guardian, runner, source publication, evidence chains, admission/consent pipelines for code execution, held stages, protected task lifecycle, verification/certification scripts and legacy workflow configurations. Reuse only independently useful tests/fixtures after removing private data.

## Method
For each feature inspect imports and implementation; pick copy/adapt/rewrite/exclude. Implement the working feature in Architect immediately rather than build a migration approval process. Record source attribution and a short note only when necessary. Do not assume the semantic engine is already Rust: the inventory confirms Rust storage/native code and substantial TypeScript semantic logic. Rust port is a development task (#4/#5), not a completed migration.
