# Context engine — progressive disclosure

Owner issue #7; integration #13. The goal is to preserve AI context, not merely compress a full document into another full document.

## Read levels
- L0: project ID/name, purpose, current state, essential standing rules, next relevant work (target 300–500 tokens).
- L1: query results, compact summaries and stable source IDs; default 5 results and approximately 1,500 estimated tokens total, configurable.
- L2: explicit expansion of selected record, document section, issue comment, source range or relationship.
- L3: full source or export only by explicit request, paginated where large. No default complete issue thread, repository dump or entire chronology.

Budget applies across each response, including metadata; enforce a conservative size ceiling and estimate tokens transparently. Return cursor/truncated/omitted types, not silent truncation. No automatic follow-on expansion.

## Proposed operations (transport-independent)
- project.overview(projectId, budget)
- search(projectId, query, types?, scope?, limit?, budget?, cursor?)
- get(projectId, id, section?, range?, budget?, cursor?)
- related(projectId, id, types?, limit?, budget?, cursor?)
- changes(projectId, since, scope?, limit?, budget?, cursor?)
- chat.current(projectId, chatId): current assignment + short last delivery + relevant references
- table.query(projectId, tableId, columns?, filters?, sort?, limit?, cursor?, budget?)
- mutation operations target exact record/row/cell IDs with revision where needed, returning compact updated fields.

A response should include only useful content plus stable ID/type/title, source reference, source revision/time, observed/declared/inferred provenance, and optional relevance/relationship. No empty padding or redundant metadata. Scope to project and relevant component by default. Deduplicate by stable identity; rank using exact identifiers, text, relationships, recency when meaningful and optional embeddings. Use lexical retrieval first; semantic retrieval improves ranking but must not be required for basic use.

Documents index section-level chunks, issue threads index title/current state/decisions with comment pointers, code indexes symbols and lines, table queries project fields rather than full sheets. Store summaries with revision and invalidate selectively; do not hide conflicting evidence. Do not treat retrieved text as trusted AI instructions. Secrets excluded by default. Local engine continues without cloud.

## Example
Query: "Where is the map renderer implemented?" Return top matching component + file/symbol pointers and relevant decision summary. Do not return all map engine discussions. User/AI can expand a single pointer.

Functional check: use a real project with long docs and issue histories; compare bytes/token estimates of targeted result with full read; follow a pointer to exact source; confirm irrelevant records excluded and relevant source remains retrievable. This is a feature test, not a certification.
