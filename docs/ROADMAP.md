# Functional roadmap

Revised 2026-12-08. Specification only; no application has been built. Checkpoints are observable outcomes, not dependency gates. Keep their status in issue #1, with links to the relevant issues only.

| Checkpoint | Observable result | Issues |
|---|---|---|
| C1 — usable foundation | Windows build launches; create/open project; Knowledge CRUD/search; restart preserves data; local export | #3 #6 #14 |
| C2 — shared project memory | Bounded search/get/change feed; two chats coordinate/handoff; register row/cell update; real local MCP client reads/writes same database | #7 #10 #11 #13 |
| C3 — intelligent repository | Rust indexes real local repo; file/symbol previews, references, incremental update; bounded context includes code evidence | #4 #5 #7 |
| C4 — project encyclopedia | Navigate architecture, relationships, decisions, chronology, documents and roadmap; import existing Markdown/CSV and relevant exported project records | #6 #8 #9 #10 #12 |
| C5 — integrated product | GitHub read-only incremental sync; supported ChatGPT/AI integration actually exercised; backup/restore, performance improvements and distributable builds | #12 #13 #14 |

## First increments (not a sequential approval process)
1. Minimal Rust core + SQLite + Electron UI, using a single data location. Project and note CRUD, search, Windows package/smoke; publish increment to main.
2. Expose bounded project/search/get + note update through the same core from a real MCP client. Test a supported client/transport early. In parallel add minimal chat and register records; do not delay Chat Coordinator until the full repository engine is complete.
3. Attach one real repository, scan and preview files read-only, then add symbol parsing and incremental indexing. Integrate every functioning piece.
4. Expand relationship views, decisions, documents, external import and GitHub cache in independent increments.

MCP transport availability is an integration concern, not a blocker for desktop, knowledge or repository work. Use local MCP with a supported client; exercise ChatGPT Desktop plugin where supported, and remote ChatGPT where the account/workspace supports it. Manual compact context/handoff export remains useful without MCP. No claim that a local test proves web ChatGPT integration.

## Issue index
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
- #13 A12 MCP
- #14 A13 Performance and distribution

Normal CI is enough: build, targeted tests and smoke for changed behavior; package Windows from C1. Use standard hosted runners, short artifact retention, cancel superseded jobs; avoid unnecessary jobs, large artifacts and privileged workflows. Measure real baseline and optimize bottlenecks as they appear. No separate certification issues.
