# Architect

Local-first project memory for software development: architecture, code intelligence, knowledge, decisions, chronology, documents, registers and chat handoffs.

Architect reads project repositories. Lab runs separately authored or acquired prototype source in an isolated browser guest. See [Lab](docs/UI-UX-LAB.md) for executable designs, source editing over MCP, fullscreen preview and cleanup. [Lab Runtime](docs/RUNTIME.md) launches approved repository profiles, inspects live instances and links test observations to project records. GitHub handles release builds.

**Current state:** Windows Build 49 is published and installed-smoke verified; remote ChatGPT MCP reads, native Lab captures and negative mutation checks were verified on a real connection. The managed Windows tunnel and automatic Janitor are available. Main also contains Prototype Studio (Build 50 under test). 0.23.1 addresses the detailed browser and Windows UX audit findings: accessible headings and landmarks, atomic theme colors, unclipped record titles, keyboard-reachable grids and compact action menus. 0.23.0 redesigns the complete workspace presentation, with full-height pages, permanent navigation, responsive layouts and progressive disclosure. 0.22.1 corrects mandatory explicit storage before startup and persists independently configurable paths. 0.22.0 adds scoped standing rules, transactional Excel workbook import, structured architecture models, durable GitHub–Work Item references, planning summaries and named call-site navigation. [Actions](https://github.com/danilo-aversa/architect/actions) report exact-commit build results; [direction issue](https://github.com/danilo-aversa/architect/issues/1) tracks remaining work. Local and tunnel-facing stdio are tested separately from external ChatGPT client setup.

[Project review ZIP](docs/REVIEW-ZIP.md) exports structured JSON for external reviewers and accepts partial returns with a preview and automatic backup. Choose Full project for restoration in a new workspace. Both options include private content.

[Project intelligence](docs/PROJECT-INTELLIGENCE.md) connects shared Knowledge, decisions, architecture, tasks and Plan evidence. Use Project intelligence in Knowledge actions for classification and impact, or discover the MCP contract with `project_query` and `view=capabilities`.

## Download

[![Download Architect for Windows x64](https://img.shields.io/badge/Download-Windows%20x64-blue)](https://github.com/danilo-aversa/architect/releases/latest/download/Architect-Windows-x64.exe)

- [Latest release](https://github.com/danilo-aversa/architect/releases/latest) — Windows installer, SHA-256 checksum and exact source commit.
- [All releases](https://github.com/danilo-aversa/architect/releases) — previous installers remain available.
- [Desktop build history](https://github.com/danilo-aversa/architect/actions/workflows/desktop.yml) — diagnostics and temporary artifacts.

An intentional installer build (Desktop release profile on main, main build-request push, or version-tag push) publishes a new immutable-by-policy release after core, renderer and packaged-app smoke tests pass. Each release has its own version/build tag and a consistent installer filename. Ordinary development pushes and integration/diagnostic runs do not publish installers. Builds are unsigned; verify the checksum and source before installing. The latest link is available once the first publication succeeds.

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

Run `cargo +stable test --workspace` for the core, `npm run package:win` for the Windows installer and `npm run smoke:win` for the packaged app. [Desktop Actions](https://github.com/danilo-aversa/architect/actions) provides explicit integration, installer and diagnostic runs; ordinary commits use path-scoped checks. First launch requires an explicit storage root; install the program into a writable directory outside AppData (e.g. H:\Architect\Program). The storage locator is a sibling file, e.g. H:\Architect\Program.storage.json. Settings → Storage exposes independently selectable data, configuration, cache, MCP, plugins, backups, exports, logs, temp and crash directories. No default AppData fallback. Set ARCHITECT_STORAGE_CONFIG or --architect-storage-config to an explicit locator when needed. Export writes a new JSON file, excluding the local root path; full project JSON import is not implemented; in-app restore and CSV/TSV, XLSX and Markdown imports are available. Settings → Back up database creates a consistent SQLite copy of all projects; this backup includes private records and source root paths and should be kept private.

Architecture now stores declared components, interfaces, contracts and their revisioned relationships with Knowledge and fingerprint-bound source evidence. See [Architecture](docs/ARCHITECTURE.md).

Knowledge contains Records and Documents views under one navigation entry. Documents provide stable hierarchical sections, section revision history, reordering and non-destructive Markdown import/export. See [Documents](docs/DOCUMENTS.md).

Settings supports non-destructive restoration of a verified Architect backup into a separate empty directory and opening another existing workspace. The original workspace remains untouched. Restore currently accepts known Architect SQLite schemas up to 2 GiB; use trusted backups only. A workspace selected through Settings persists in the storage locator for future normal launches. Changing the Data directory copies the database consistently into a new destination without deleting the original; use Open existing workspace to select an existing database. Existing backups and exports are not silently moved. Legacy AppData workspaces must be recovered using a trusted SQLite backup restored into an explicitly chosen directory.

Architect checks Lab source files, including earlier revisions, before saving a backup. If the check fails, keep your previous backups. Restore an intact copy into a new directory. If you need to recover other data from a damaged workspace, **Open existing workspace** lets you review the warning and cancel before switching.

MCP supports an explicitly selected document (read-only by default, with separate section-edit permission) and cross-domain `search_project` under a single response budget. Registers support atomic CSV/TSV import into a new text register and full CSV export with spreadsheet formula protection. See [Registers](docs/REGISTERS.md).

Conversation-bound worker grants can coexist independently of a Direction grant. Workers read their own assignment, start and deliver/release it; Direction saves Work Items and reserves free slots. A handoff rejects subsequent calls from the old grant. This is configured identity, not automatic detection of ChatGPT tabs. See [Collaboration](docs/COLLABORATION.md).

GitHub integration reads repository metadata, issues/PRs and commits into a persistent local cache, with conditional refresh and session-only optional authentication. No GitHub writes. See [Integrations](docs/INTEGRATION.md).

## UI library

Architect uses the original Workbench shared React component library and Foundation design tokens. All production renderer features must use the public shared components. `npm run test:ui` verifies the entire renderer with zero legacy baseline; packaged smoke checks runtime controls and shared token propagation. See [UI library](docs/UI-LIBRARY.md).


## Lab workspace

Open **Lab → Design gallery** to use an executable prototype, play a declarative design or view a reference image. The Library provides native components, reusable source components and contextual usage guidance. Catalogue transfers preserve the saved designs and their sources. [Design system and prototype studio](docs/UI-UX-DESIGN-SYSTEM.md)

The existing Local and Remote connections can create and edit prototype sources with Architecture write sharing. Enable **Lab previews and captures** on the connection to inspect the rendered design, collect diagnostics and compare revisioned evidence. [Lab guide](docs/UI-UX-LAB.md)

## Managed tunnel and maintenance

The existing private Architect remote connection can be managed from AI context → Remote connection → Tunnel manager. Configure the installed OpenAI tunnel client, real tunnel ID and runtime key once. Auto-start restores only an explicitly authorized grant. Settings → Storage & maintenance provides automatic safe cleanup, retention settings and storage usage. No repository or project history is automatically deleted. See [plugin setup](docs/PLUGIN.md#managed-openai-secure-tunnel-windows).

### Portable projects

Project settings → **Export portable project** creates a single-project SQLite package. **Import project** in the project list adds it to another workspace without replacing existing projects. The current schema version is required; existing project/record identities cause an atomic refusal, not a merge. Stable IDs, revisions, authored relationships, documents, registers, architecture layout and optional UI reference images travel together. Metadata-only transfers retain image references and keep the imported records editable. The attached source root, GitHub cache, collaboration request receipts and machine-local MCP authorizations do not travel. The existing JSON export remains available for external interchange; the new package is the supported round-trip format. Only import trusted packages.
