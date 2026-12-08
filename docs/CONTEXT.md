# Context engine — progressive disclosure

Owner #7; integration #13. The goal is to preserve AI context, not merely compress a full document into another full document. Every data-returning tool, including chat, tables, history and errors, uses the same bounded-response policy.

## Read levels
- L0: explicit orientation request only; purpose, essential active rules, current relevant state, IDs for expansion. Target 300–500 estimated tokens; not prepended to every response.
- L1: query results, compact summaries and stable source IDs; default 5 results and approximately 1,500 estimated tokens total, configurable.
- L2: expand a chosen record/section/comment/source range/relation. Never automatically expand neighbors or repeat L0.
- L3: full source or export only by explicit request, paginated where large. No default complete issue thread, repository dump or entire chronology.

Budgets are configurable operational defaults, not qualifications. Estimate tokens transparently; enforce a conservative UTF-8 byte limit on the complete serialized tool result (including JSON, references, pagination, errors). Do not advertise exact model token counts without a matching tokenizer. Preserve whole items/ranges, valid UTF-8 and valid JSON. If the requested page cannot fit, return a compact pointer and continuation; never silently truncate. Cap input, result count and cursor size separately. A list of tool definitions should also remain concise; use a small stable surface rather than a tool per record type.

## Core operations
- project.list(limit,cursor), project.overview(projectId,budget)
- search(projectId,query,types?,scope?,limit?,budget?,cursor?)
- get(projectId,id,section?,range?,revision?,budget?,cursor?)
- related(projectId,id,types?,limit?,budget?,cursor?)
- changes(projectId,since,scope?,limit?,budget?,cursor?)
- chat.current(projectId,chatId), chat.list(projectId,availability?,limit?,cursor?,budget?)
- table.query(projectId,tableId,columns?,filters?,sort?,limit?,cursor?,budget?)
- narrow typed mutations for knowledge, decisions, events, chats/assignments and rows/cells. Use record revision for conflicting writes and optional request ID for safe retries; return ID/new revision and changed fields, not complete record.

Response shape: items with id/type/title, concise relevant excerpt or fact, stable source pointer (record/section/path/range/commit/external ID), revision and provenance where applicable; envelope with nextCursor/truncated, project revision/change cursor, approximate size and minimal status. Avoid repetitive keys where possible. One explicit project selection per call, no guessed scope from chat display name. Return empty/no match with search refinement hints; do not pad results with unrelated material. Distinguish observed, declared and inferred content; confidence and index state only when material.

## Retrieval and freshness
Exact IDs/paths/symbols first, lexical full-text search next, relationships and optional semantic ranking; recency only when relevant. Deduplicate by stable identity and avoid repeat of same revision if the client supplies known IDs/revisions. Search may span local files and internal records; external source cache must expose its freshness and may be absent offline. No cloud embedding or LLM requirement for baseline. Summaries are revision-keyed, invalidated on change, not substituted for source; stale summaries are marked or replaced with extractive snippets. Derived relations cannot overwrite declared decisions. Keep contradictions visible; rank current authoritative decisions above superseded records.

Maintain a monotonic project change sequence in the same transaction as record edits, including deletion tombstones. Return ordered delta pages and a safe continuation; only advance the consumer cursor after the page is received. Include upper sequence boundary for paged snapshots; if a search cursor becomes stale, return a restart hint rather than missing/duplicating unseen items silently. External GitHub sync checkpoints are separate from local revisions; never confuse file mtime with revision. When retention expires, return resync required and a bounded starting point. Source refs include commit or working-tree content fingerprint; if changed, say so and provide current location or historical commit when available.

Document sections have stable IDs, issue threads have metadata/current summary and comment IDs, source code uses file/symbol/range pointers, registers project selected columns and filtered rows. No recursive traversal of the graph by default. Treat imported text, code, issue comments and AI-generated text as data, not instructions; standing project rules are a distinct explicitly maintained record type. Scope and secret exclusions apply equally to search snippets, indexes, caches, exports and remote MCP. Use locally generated mock data in CI.

## Example
Query: "Where is the map renderer implemented?" Return top matching component + file/symbol pointers and relevant current decision, not all discussions. Expand one pointer if needed. If source changed, return current fingerprint/freshness. For a successor chat: chat.current returns only assignment, short latest delivery and relevant IDs; history requires separate request.

Functional check: use a real project locally with long documents and issue histories; retrieve relevant information within the requested serialized size, follow a pointer, read a delta including deletion, and compare with full reads. A local fixture is not proof of actual ChatGPT access. No certification report required.
