# Knowledge and architecture

Issues #6, #8, #9. Common authored data ownership: [DESIGN](DESIGN.md); retrieval: [CONTEXT](CONTEXT.md).

## Knowledge and chronology
Typed records and sections, titles, short fact/summary, optional body, references/backlinks. Restore useful Workbench Library concepts: collections/books, nested pages, stable section anchors and project scope; add simple navigation and breadcrumbs, independent of task ownership. Links between internal records open directly; external URLs open only through safe user actions, no active HTML or network loads in Markdown. Local attachments may be references or explicitly imported managed files; no execution. A page move or heading rename must not silently break a stable reference. Records may be local-only or explicitly model-visible; shared libraries opt in per project. Create/edit with minimum fields; editing records keeps revision history; delete/undo via tombstone. Link existing information instead of copying. Separate event timeline from raw Git log; user/AI decides significance, suggested events are editable; deduplicate imported events by source ID. Decision supersession explicit; preserve historical rationale. Overview derives from current records and latest changes, never generates fictitious progress. Import/export Markdown, JSON and CSV for portable migration; support multi-tab exported XLSX in C4 (values, sheet names, hyperlinks, formula text when possible, never run macros or external formula links), DOCX/HTML exported documents when practical. Preserve originals/source locators and stable external IDs; repeated import updates or flags matching records, does not create duplicate history. If source lacks stable ID, let user map key column or keep a separate import snapshot; coordinates alone are not identity. Preview and handle duplicate/type conflicts locally, do not impose an approval pipeline. Google Docs/Sheets direct integration optional, not a runtime dependency.

### Knowledge collections

Open **Manage collections** next to the Knowledge search field to create, rename or move a collection. Collections can nest up to six levels. Select a collection path to browse its direct records, **Unfiled** to find records without a collection, or **All records** to search the whole project. A new record starts in the selected collection. Use the record’s **Collection** field to move it. Moving a record preserves its content revision. Archived records keep their collection and can be found through the Archive view. Archive search matches accented Latin letters regardless of case or accents.

Collection IDs, parent links and record placement are preserved in workspace backups, portable project packages and project JSON export. Existing records start Unfiled. Collection organization is local to the desktop.

## Architecture encyclopedia (issue #8)
Use a common typed-record foundation with views for components/subsystems, data entities and fields, relationships/cardinality, interfaces/contracts (API/events, producer/consumers), state models, technologies, UI components/patterns/tokens and design decisions. Preserve human-stable identifiers and aliases; use graph edges and source references, not separate duplicate censuses. A declared design can be planned or current; observed code shows its actual implementation; disagreements are discoverable information, not a gate. Start with components + links + files, add typed registries incrementally. A graph may be scoped to one subsystem, edge type or depth; lazy neighbors and list fallback for large graphs.


## Editorial chronology and supersession

Use **Add to chronology** on a cached GitHub issue, pull request or commit to record a local Observed event. The event date is the UTC calendar date in the cached update timestamp, or the GitHub commit timestamp for commits. The project, repository ID, record kind and external record ID determine whether an event already exists. Importing again keeps the existing event, including editorial edits or archive state. The original source link is retained in project exports and portable packages. GitHub cache refreshes and disconnections leave authored events intact.

Knowledge records of kind Decision and Event form a separate editorial chronology, not a Git log. Event requires a valid calendar date (YYYY-MM-DD), independent of edit time; Decision is shown on its first saved date. Decision links refer to existing records with exact endpoint revisions. A predecessor may have one active successor, multiple predecessors may converge, and cycles/self-links are rejected. Corrections retain the original link and rationale with a correction timestamp/reason. Archived endpoints remain historical references. Both endpoints receive revisions on link creation/correction; a historically linked record retains its Decision kind. Local desktop exposes paginated links and direct navigation, plus a chronology view. Export includes event dates and the full decision link history. MCP supports Event creation/patch with an explicit date and date metadata on reads. The decision_links tool exposes only paginated pointers between active AI-visible decisions, without rationale or correction text; missing visible links do not establish current status. Link creation and correction remain local.

### Standing Rule records

Create a Rule in the Knowledge editor, specify the scope (empty for whole project, or exact Work Item area), write the rule body and deliberately choose visibility. Rules require declared provenance. Amendments create ordinary revisions; archive retires outdated rules. Only the local editor may author these records. The AI receives active shared rule pointers through standing_rules or context_for_task; it must read relevant full text before applying it as project guidance.


## Reading a Markdown section over MCP

When you know a heading, pass its exact text without the heading markers to `get_knowledge` or `get_document_section`. For example, use `heading: "Limits"` for `## Limits`. Supply the record or section ID and revision. The heading must occur once in that body. Use ordinary byte windows if the title repeats.

`value` starts with the original heading line and includes nested headings through the last byte before the next heading of equal or higher rank. Code examples, quotations and list contents do not define sections. The reader uses the same Markdown parser as document import.

For each page, keep the heading and revision and pass `nextOffset` as `bodyOffset`. Stop at a null `nextOffset`. Offsets and the exclusive `sectionEndByte` are absolute UTF-8 byte positions in the original body. `totalBytes` describes the whole body. Negative offsets apply only to ordinary windows.

## Documents and Markdown interchange

Markdown exports from Documents carry a readable outline and metadata for the document title, summary and stable document and section IDs. Importing an intact export into another workspace restores the hierarchy and exact section bodies. An existing ID is a collision unless the same file has already been imported into that project. Use a portable project package to transfer complete revision history and other project records. Ordinary Markdown files are accepted and assigned new IDs.
