# Architect

Local-first project memory for software development: architecture, code intelligence, knowledge, decisions, chronology, documents, registers and chat handoffs.

Architect reads and describes source code; it never writes, executes, tests, approves or publishes it. GitHub and external tools own development execution.

**Current state:** [C1 v0.1.0 Windows build and smoke passed](https://github.com/danilo-aversa/architect/actions/runs/48239585433); C2 context, local MCP, Work Items and Chat Coordinator implementations on main; see the latest Desktop Actions result. Initial desktop app, Rust SQLite core, project and Knowledge CRUD, scoped search, revisions, archive/restore and JSON export. Initial C2 adds scoped AI-visible search, explicit body windows, visible delta stream and compact context export. The local MCP bridge uses the running desktop, an explicitly selected project, and read-only access by default. Collaboration adds persistent work IDs, chat slots, assignment, delivery and handoff history. Collaboration remains local UI only; repository indexing, general registers and remote MCP are not yet available.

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

Run `cargo +stable test --workspace` for the core, `npm run package:win` for the Windows installer and `npm run smoke:win` for the packaged app. [Desktop Actions](https://github.com/danilo-aversa/architect/actions) builds and tests main. Data stays in Electron's userData directory; set ARCHITECT_DATA_DIR before launch to use another directory. Export writes a new JSON file, excluding the local root path; imports and full restore are not implemented yet.
