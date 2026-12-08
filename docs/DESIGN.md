# System and data design

Working design; keep interfaces small and change them when implementation evidence warrants it. Issues #3–#14 contain feature details.

## Architecture
Desktop UI: reuse Electron/React/TypeScript patterns. Thin main/preload with typed scoped API and normal isolation. Local database: SQLite with transactions, migrations and FTS where useful. Rust core for repository scan, incremental index, parsing, search and semantic ranking; use a simple bounded typed bridge (initially a local sidecar or native binding selected after a real integration experiment). No mandatory cloud service or background coordinator. One authority for each record, no duplicate databases. Index is rebuildable, user content is backed up.

Data model: Project, SourceRoot, FileRef, SymbolRef, Component, Relationship, KnowledgeRecord, Document/Section, Decision, Event, WorkItem, Chat/Assignment/Handoff, Table/Column/Row. Stable IDs, project scope, revisions/timestamps, references. Observed facts vs declared decisions vs AI inferences distinguished. GitHub is authoritative for external issues/PRs/commits; Architect authoritative for internal knowledge. GitHub integration read-only. Source file access read-only; user-approved data edits apply only to Architect's own records.

## Chat Coordinator (issue #11)
One compact register: chat ID, label/role, area, link, availability, timestamp, current assignment, latest delivery, predecessor/successor. Optional status Free/Reserved/Busy with lightweight atomic reservation; status is availability, not success. Handoff creates successor and copies relevant links/summary only; history accessible separately. User or AI can query free chats or one record and update one field. No execution authorization, autonomous orchestration, forced check-in or dependency on Architect to develop. Initial version manual; no claim to automatically control ChatGPT tabs.

## Registers (issue #10)
User-defined tables with stable row/column IDs and basic typed fields. Filter, sort, search, update cells, import/export CSV, copy/paste TSV; links to records and saved views. Display projections of chat or project data rather than duplicate it. MCP selects only requested columns and matching rows; update by ID/revision. Simple aggregates/formulas later if needed, not a spreadsheet-suite clone.

## Performance
Initial load bounded, paginated lists/virtualized large tables, background scans cancellable, incremental by file fingerprint/revision, ignore large/generated dirs, cache with size limits. Start with lexical search and TS/JS/Rust parsing; fallback text. Optional embeddings must not block offline use. Measure baseline on actual projects rather than declare performance guarantees in advance.

## Security and resilience
Normal application security (scoped roots, symlink boundary, safe renderer, secret exclusions, authenticated remote MCP, least privilege, backups). No custom verification chain for development. Errors local to the function, read-only source roots, offline knowledge available when GitHub/MCP unavailable.
