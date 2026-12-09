# Functional roadmap

Revised 2026-12-08. C1 v0.1.0 [built and smoke-tested](https://github.com/danilo-aversa/architect/actions/runs/48239585433). C2 partial: v0.13.0 verified scoped local MCP (21 tools), bounded context, Work Items/chat read access, typed registers and separate tunnel-facing grant. C3 verified initial syntax/index/source access and watcher on fixtures; full type resolution, large-project optimization and persistent cache remain. C4 partial: v0.13.0 verified authored architecture and source links; v0.14 documents and v0.15 restore are separate increments. Actual remote ChatGPT registration remains unverified. Checkpoints are observable outcomes, not dependency gates. Keep their status in issue #1, with links to the relevant issues only.

| Checkpoint | Observable result | Issues |
|---|---|---|
| C1 — usable foundation | Windows build launches; create/open project; Knowledge CRUD/search; restart preserves data; local export | #3 #6 #14 |
| C2 — shared project memory | Bounded context; minimal WorkItems and chat handoff; register cell update; real local MCP read/write, shared skills, early remote MCP endpoint/connection attempt | #7 #10 #11 #12 #13 |
| C3 — intelligent repository | Rust indexes real local repo; file/symbol previews, references, incremental update; bounded context includes code evidence | #4 #5 #7 |
| C4 — project encyclopedia | Navigate architecture, entities/contracts, decisions, chronology, hierarchical documents and roadmap; import exported documents and multi-sheet registers | #6 #8 #9 #10 #12 |
| C5 — integrated product | GitHub read-only sync; local and remote MCP plugin distributions, actual supported client use, backup/restore and performance. Remote activation depends on client eligibility. | #12 #13 #14 |

## First increments (not a sequential approval process)
1. Minimal Rust core + bundled SQLite + Electron UI, using a single data location. Project and note CRUD, search, portable export, Windows package/smoke; publish increment to main. Start with one `apps/desktop` and one `crates/core` workspace; shared wire types/schema in one place. No scaffolding for all future subsystems, custom runner, or full feature UI before this works.
2. Use the [shared skills](PLUGIN.md) immediately. Expose bounded project/search/get + note update through the same core from a real MCP client. Develop local and remote connection paths in parallel as soon as the API is ready. Exercise a local personal/repo-marketplace plugin with ChatGPT Desktop as early as account/client availability allows; do not assume public directory approval is required for private testing. In parallel add minimal WorkItems (stable Work ID/title/next action/status/link), chat and register records, including compact handoff and a single-cell edit. WorkItems are an early data slice of #12, not dependent on GitHub or the roadmap UI. Do not delay collaboration until the full repository engine is complete.
3. Attach one real repository, scan and preview files read-only, then add symbol parsing and incremental indexing. Integrate every functioning piece.
4. Expand relationship views, decisions, documents, external import and GitHub cache in independent increments. Ship usable register/document import separately from advanced graph, formulas or semantic features.

MCP transport availability is an integration concern, not a blocker for desktop, knowledge or repository work. Local stdio client, personal ChatGPT Desktop plugin, and supported remote ChatGPT are separate use cases. Test the actual client early; manual compact context/handoff export and import remain useful without MCP. No claim that a local test proves web ChatGPT integration. See [integration](INTEGRATION.md#integration).

## Issue index
Open the relevant issue and linked feature spec only. The core design is not required reading for unrelated features.

- #1 A00 Direction and checkpoints
- #2 A01 Recovery (within each implementation)
- #3 A02 Desktop/workspace/persistence
- #4 A03 Rust repository intelligence
- #5 A04 Rust semantic intelligence
- #6 A05 Knowledge and relations
- #7 A06 Context engine
- #8 A07 Architecture
- #9 A08 Decisions and chronology
- #10 A09 Documents and registers
- #11 A10 Chat Coordinator
- #12 A11 GitHub and planning
- #13 A12 MCP and shared AI plugins ([spec](PLUGIN.md))
- #14 A13 Performance and distribution

Normal CI is enough: build, targeted tests and smoke for changed behavior; package Windows from C1. Use standard hosted runners, short artifact retention, cancel superseded jobs; avoid unnecessary jobs, large artifacts and privileged workflows. Measure real baseline and optimize bottlenecks as they appear. No separate certification issues.
