# Reading and editing content blocks

Markdown bodies retain stable, inert block anchors. Body offsets are UTF-8 bytes. A parent revision pins every block revision, including source bundles. Use the existing Knowledge and Documents grants.

## First save

For `create_knowledge` or `create_document_section` with `blockEdits`, send the Markdown body and 1–32 new `put` entries together. Core writes the anchors. Omit the array for text alone. Use a fresh UUID for each block. Supply a short conclusion once in the body. Give each block a searchable title and summary. The receipt includes the saved parent revision and `blocks` in reading order with exact IDs and revisions.

For example, a short decision such as “We use UTC so reports share one cutoff” needs only prose. For an invitation flow with two outcomes, put the following entry in `blockEdits` when the body contains the standalone paragraph “Expired invitations can be renewed.” Replace the example UUID.

```json
{"op":"put","id":"e7bef188-98bd-461a-bf46-24e23bd62bad","kind":"diagram","title":"Invitation expiry","summary":"How renewal differs from acceptance.","afterText":"Expired invitations can be renewed.","payload":{"source":"flowchart LR\nA{Valid?} -->|Yes| B[Accept]\nA -->|No| C[Renew]"}}
```

Omit `afterText` to append. Otherwise quote one exact, unique top-level paragraph in the original body. Entries at the same position keep list order. A missing, nested or ambiguous paragraph rejects the whole write. On a lost response retry with the same parent ID, original outline revision for sections and identical fields and operations. On a conflict retrieve the current record before reconciling.

When only the update tool accepts blocks, create readable text first. Use the returned revision to add the new blocks in one update. If that fails, report the saved text and missing blocks. Check existing IDs before retrying. Pass JSON objects directly. If a client only accepts serialized strings, keep a readable fallback and disclose the limitation.

## Selection and payloads

- For values that will change independently, use a `table` with `columns` containing a UUID, title and type, and `rows` with a UUID and cells in column order. Both UUID fields are `id`. Preserve text codes like “001”, typed numbers, booleans, calendar dates and null. Use `setCell` for a single price.
- For a trend, use a `chart` with `configuration` containing type and unit and `data` containing categories and series. Give each series a UUID in `id`, a label and values. Preserve IDs on a later replacement.
- When a shared register already owns the values, prefer a `reference` with `mode="live"`, `target` containing `kind="register"`, its id and ordered columnIds, and a view such as `line`. For historical evidence use a permitted snapshot of a register, graph or component, or pin a component, prototype or event revision. Never copy unavailable data.
- For a spatial relationship use a `drawing` with SVG source or an `image` with a managed assetHash and alt text. For an exploratory calculator prefer an existing prototype reference or an `interactive` source bundle. Keep a single result in prose. Execution always needs explicit activation.

## Locate and edit

- If the table's column names are unknown, request `view="data"` and `rowLimit=0` for column IDs, types and row count without cell values. When you know the names, go straight to `rowMatch` and `columnTitles` in one read.

- Discover with `search_project` using the `contentBlocks` domain, or call `read_content_blocks` with a focused query and omit the parent ID. Set `documentId` to search the selected shared document. Search and task packets return descriptors and exact parent and block revisions.

For a `search_project` hit, `id` and `revision` identify the parent, while `blockId` and `blockRevision` identify the block. For a `read_content_blocks` search hit, use `parentId` and `parentRevision` for the parent and the hit’s own `id` and `revision` for the block.

- To inspect a known parent, call `read_content_blocks` with its `id`, exact `revision` and optional `documentId`. Set `sinceRevision` to compare against an earlier accessible revision and receive added, revised, relocated or removed block descriptors.

- For `view="data"`, supply the parent `id` and either `blockId` or the exact, case-sensitive block title in `query`. The title must be unique in that parent revision. If it is ambiguous, read the outline and use `blockId`. Use `rowId` and `columnId` for one table cell. For a known key, pass `rowMatch` with `columnTitle` or `columnId` and the exact typed `value`, e.g. `{"columnTitle":"Depot code","value":"0017"}`. Use `columnTitles` to return only the named columns in the requested order, or `columnId` for a single column. Follow `nextRowOffset` with the original parent revision for duplicate matches. For a long single cell add `cellOffset: 0` to read a UTF-8 window, or use a negative offset such as `-256` for the ending. A negative start expands to the preceding character boundary. Continue with the returned `nextOffset` as `cellOffset` and the original parent revision. Use `seriesId` and bounded row windows for a chart. A project reference requires its own source grant. Live references can change as the source changes, while snapshots record what was captured at save.

- Request `view="source"` with the exact parent and block revisions. For an interactive block, omit `path` to list files and pass it to retrieve a file. Continue with `sourceOffset` from the returned `nextOffset`. A diagram or drawing returns a UTF-8 source window.

- Write through `update_knowledge.patch.blockEdits` or `update_document_section.blockEdits`. Use `setCell` for stable row and column IDs, `replaceSource` for one exact and unique diagram or SVG passage, and `editSource` for hash-checked interactive file edits. A `put` to create an interactive block carries an executable runtime manifest and source operations such as a file `put`. Keep source code as authored data and use the explicit Run control in Architect to open its preview.

- Supply the expected parent and block revisions. Read the returned revision after each write. An unchanged payload and description can leave both revisions unchanged. A conflict calls for a fresh descriptor or source window. When restoring a Knowledge anchor, use an exact block revision from an accessible parent revision. Local-only history stays private.

- A native project package preserves editable payloads and history. Markdown export projects the content into a readable document.
