# Functional roadmap

Initial baseline: 2026-12-08. All items are planned, not implemented. Work in parallel where genuinely independent. Checkpoint completion means actual user-visible behavior, not a certificate.

| Checkpoint | Observable result | Issues |
|---|---|---|
| C1 — usable foundation | Launch desktop; create/open project; create/search Knowledge; restart without data loss | #2 #3 #6 |
| C2 — intelligent repository | Index a real local project; inspect files and symbols; retrieve bounded context and update incrementally | #4 #5 #7 |
| C3 — project encyclopedia | Navigate components, relations, decisions, chronology and documents; simple roadmap | #6 #8 #9 #10 #12 |
| C4 — collaboration memory | Register chat, hand off task, query/update structured register | #10 #11 |
| C5 — integrated product | Real MCP client reads/writes project knowledge; GitHub read-only; export/backup; installable Windows build | #12 #13 #14 |

## Issue index
- #1 A00 Direction and checkpoints
- #2 A01 Recovery (ongoing within each implementation)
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

## First working slice
Create a minimal shell, SQLite project and Knowledge CRUD/search; package and launch it. Recovery is an implementation activity, not a gate. Next, connect a real local repository to search and bounded context. A thin MCP slice and chat/register UI may be developed earlier if the data contract is ready.

Use normal development checks. Track measurable startup, indexing delta, query latency and RAM on representative projects as features land. Do not invent benchmark results. No separate certification issues. Keep this page short; detail lives in the respective issues.
