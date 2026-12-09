# Architect

Local-first project memory for software development: architecture, code intelligence, knowledge, decisions, chronology, documents, registers and chat handoffs.

Architect reads and describes source code; it never writes, executes, tests, approves or publishes it. GitHub and external tools own development execution.

**Current state:** [0.21.0 Windows packaged UI and functional smoke PASS](https://github.com/danilo-aversa/architect/actions/runs/48277961840); [Knowledge ↔ Architecture reverse navigation PASS](https://github.com/danilo-aversa/architect/actions/runs/48279955324). Current main adds editorial chronology, revisioned decision supersession, links to documents/sections/Work Items, and explicit task context; see [current Actions](https://github.com/danilo-aversa/architect/actions) for exact commit results and [direction issue](https://github.com/danilo-aversa/architect/issues/1) for remaining work. Local and tunnel-facing stdio are tested separately from actual ChatGPT registration. No external tunnel is provisioned automatically.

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

Run `cargo +stable test --workspace` for the core, `npm run package:win` for the Windows installer and `npm run smoke:win` for the packaged app. [Desktop Actions](https://github.com/danilo-aversa/architect/actions) builds and tests main. Data stays in Electron's userData directory; set ARCHITECT_DATA_DIR before launch to use another directory. Export writes a new JSON file, excluding the local root path; full project JSON import is not implemented; in-app restore and CSV/TSV and Markdown imports are available. Settings → Back up database creates a consistent SQLite copy of all projects; this backup includes private records and source root paths and should be kept private.

Architecture now stores declared components, interfaces, contracts and their revisioned relationships with Knowledge and fingerprint-bound source evidence. See [Architecture](docs/ARCHITECTURE.md).

Documents provide stable hierarchical sections, section revision history, reordering and non-destructive Markdown import/export. See [Documents](docs/DOCUMENTS.md).

Settings supports non-destructive restoration of a verified Architect backup into a separate empty directory and opening another existing workspace. The original workspace remains untouched. Restore currently accepts known Architect SQLite schemas up to 2 GiB; use trusted backups only. A workspace selected through Settings applies to the relaunched instance; a normal launch returns to its default or ARCHITECT_DATA_DIR workspace.

MCP supports an explicitly selected read-only document and cross-domain `search_project` under a single response budget. Registers support atomic CSV/TSV import into a new text register and full CSV export with spreadsheet formula protection. See [Registers](docs/REGISTERS.md).

Conversation-bound worker grants can coexist independently of a Direction grant. Workers read their own assignment, start and deliver/release it; Direction saves Work Items and reserves free slots. A handoff rejects subsequent calls from the old grant. This is configured identity, not automatic detection of ChatGPT tabs. See [Collaboration](docs/COLLABORATION.md).

GitHub integration reads repository metadata, issues/PRs and commits into a persistent local cache, with conditional refresh and session-only optional authentication. No GitHub writes. See [Integrations](docs/INTEGRATION.md).

## UI library

Architect uses the original Workbench shared React component library and Foundation design tokens. All production renderer features must use the public shared components. `npm run test:ui` verifies the entire renderer with zero legacy baseline; packaged smoke checks runtime controls and shared token propagation. See [UI library](docs/UI-LIBRARY.md).
