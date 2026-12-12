# Reading and editing content blocks

Markdown bodies retain stable, inert block anchors. Body offsets are UTF-8 bytes. A parent revision pins every block revision, including source bundles. Use the existing Knowledge and Documents grants.

- Discover with `search_project` using the `contentBlocks` domain, or call `read_content_blocks` with a focused query and omit the parent ID. Set `documentId` to search the selected shared document. Search and task packets return descriptors and exact parent and block revisions.

For a `search_project` hit, `id` and `revision` identify the parent, while `blockId` and `blockRevision` identify the block. For a `read_content_blocks` search hit, use `parentId` and `parentRevision` for the parent and the hit’s own `id` and `revision` for the block.

- To inspect a known parent, call `read_content_blocks` with its `id`, exact `revision` and optional `documentId`. Set `sinceRevision` to compare against an earlier accessible revision and receive added, revised, relocated or removed block descriptors.

- Request `view="data"` for one block ID. Use `rowId` and `columnId` for one table cell. For a known key, pass `rowMatch` with `columnTitle` or `columnId` and the exact typed `value`, e.g. `{"columnTitle":"Depot code","value":"0017"}`. Use `columnTitles` to return only the named columns in the requested order, or `columnId` for a single column. Follow `nextRowOffset` with the original parent revision for duplicate matches. For a long single cell add `cellOffset: 0` to read a UTF-8 window, or use a negative offset such as `-256` for the ending. A negative start expands to the preceding character boundary. Continue with the returned `nextOffset` as `cellOffset` and the original parent revision. Use `seriesId` and bounded row windows for a chart. A project reference requires its own source grant. Live references can change as the source changes, while snapshots record what was captured at save.

- Request `view="source"` with the exact parent and block revisions. For an interactive block, omit `path` to list files and pass it to retrieve a file. Continue with `sourceOffset` from the returned `nextOffset`. A diagram or drawing returns a UTF-8 source window.

- Write through `update_knowledge.patch.blockEdits` or `update_document_section.blockEdits`. Use `setCell` for stable row and column IDs, `replaceSource` for one exact and unique diagram or SVG passage, and `editSource` for hash-checked interactive file edits. A `put` to create an interactive block carries an executable runtime manifest and source operations such as a file `put`. Keep source code as authored data and use the explicit Run control in Architect to open its preview.

- Supply the expected parent and block revisions. Read the returned revision after each write. An unchanged payload and description can leave both revisions unchanged. A conflict calls for a fresh descriptor or source window. When restoring a Knowledge anchor, use an exact block revision from an accessible parent revision. Local-only history stays private.

- A native project package preserves editable payloads and history. Markdown export projects the content into a readable document.
