# Architect

Local-first project memory for software development: architecture, code intelligence, knowledge, decisions, chronology, documents, registers and chat handoffs.

Architect reads and describes source code; it never writes, executes, tests, approves or publishes it. GitHub and external tools own development execution.

**Current state:** [C1 v0.1.0 Windows build and smoke passed](https://github.com/danilo-aversa/architect/actions/runs/48239585433); [v0.7.0 Windows packaged smoke and 13 Rust tests passed](https://github.com/danilo-aversa/architect/actions/runs/48250256028). v0.8.0 adds separate local and remote grants; [current application build](https://github.com/danilo-aversa/architect/actions/runs/48250949496). C2 and C3 remain partial. Initial desktop app, Rust SQLite core, project and Knowledge CRUD, scoped search, revisions, archive/restore and JSON export. Initial C2 adds scoped AI-visible search, explicit body windows, visible delta stream and compact context export. The local MCP bridge uses the running desktop, an explicitly selected project, and read-only access by default. Collaboration adds persistent work IDs, chat slots, assignment, delivery and handoff history. Local MCP supports explicit read-only collaboration sharing and optional sharing of one register with independently enabled cell writes. Connections are pinned to their original authorization and must reconnect after re-enabling. Registers support typed cells, search/sort, paging, revision-aware updates and page CSV copy. Repository browser uses a bounded background inventory, ignore rules, incremental refresh and on-demand text previews. Tree-sitter syntax indexing for Rust, JS, TS and TSX adds searchable declarations, static import observations, heuristic relative-path candidates and fingerprint-checked source navigation. Explicit source sharing adds read-only MCP snapshot search and exact fingerprint-bound byte ranges; root changes revoke that scope. Optional native file notifications provide coalesced incremental refresh and periodic reconciliation. Compiler/type resolution and register imports remain pending. See [private remote connection setup](plugins/README.md#private-remote-connection-with-secure-mcp-tunnel). A separate opt-in remote grant is implemented for private Secure MCP Tunnel stdio; actual tunnel provisioning, ChatGPT registration and remote tool use are not yet verified.

## Start here
- [Current direction and checkpoint](https://github.com/danilo-aversa/architect/issues/1) — then open only the relevant issue.
- [First usable increment](docs/ROADMAP.md#first-increments-not-a-sequential-approval-process) — actual application, not a new planning or approval phase.
- [Development rules](AGENTS.md)
- [Roadmap](docs/ROADMAP.md)
- [Context contract](docs/CONTEXT.md)
- [Core system design and focused feature specs](docs/DESIGN.md)
- [Recovery map](docs/RECOVERY.md)
- [AI plugins and skills](docs/PLUGIN.md) — shared guidance, required local and remote MCP variants.

Do not load all documents or issue threads by default. Functional-first, main-first, context-on-demand.

The repository is currently public and MIT for development/standard GitHub-hosted CI; this is not a permanent distribution decision. Published material remains public in existing copies/forks. See LICENSE; do not expose private project data or legacy source not intended for public MIT distribution.

## Development

Windows (Node 24, current stable Rust):

```powershell
npm install
npm run core:build
npm run dev
```

Run `cargo +stable test --workspace` for the core, `npm run package:win` for the Windows installer and `npm run smoke:win` for the packaged app. [Desktop Actions](https://github.com/danilo-aversa/architect/actions) builds and tests main. Data stays in Electron's userData directory; set ARCHITECT_DATA_DIR before launch to use another directory. Export writes a new JSON file, excluding the local root path; imports and in-app restore are not implemented yet. Settings → Back up database creates a consistent SQLite copy of all projects; this backup includes private records and source root paths and should be kept private.

Architecture now stores declared components, interfaces, contracts and their revisioned relationships with Knowledge and fingerprint-bound source evidence. See [Architecture](docs/ARCHITECTURE.md).

Documents provide stable hierarchical sections, section revision history, reordering and non-destructive Markdown import/export. See [Documents](docs/DOCUMENTS.md).

Settings supports non-destructive restoration of a verified Architect backup into a separate empty directory and opening another existing workspace. The original workspace remains untouched. Restore currently accepts known Architect SQLite schemas up to 2 GiB; use trusted backups only. A workspace selected through Settings applies to the relaunched instance; a normal launch returns to its default or ARCHITECT_DATA_DIR workspace.

MCP supports an explicitly selected read-only document and cross-domain `search_project` under a single response budget. Registers support atomic CSV/TSV import into a new text register and full CSV export with spreadsheet formula protection. See [Registers](docs/REGISTERS.md).

Conversation-bound worker grants can coexist independently of a Direction grant. Workers read their own assignment, start and deliver/release it; Direction saves Work Items and reserves free slots. A handoff rejects subsequent calls from the old grant. This is configured identity, not automatic detection of ChatGPT tabs. See [Collaboration](docs/COLLABORATION.md).

GitHub integration reads repository metadata, issues/PRs and commits into a persistent local cache, with conditional refresh and session-only optional authentication. No GitHub writes. See [Integrations](docs/INTEGRATION.md).

## UI library

Architect uses the original Workbench shared React component library and Foundation design tokens. All production renderer features must use the public shared components. `npm run test:ui` verifies the entire renderer with zero legacy baseline; packaged smoke checks runtime controls and shared token propagation. See [UI library](docs/UI-LIBRARY.md).
