# Resume and measure a real task

## Cold worker

Start with `current_chat`. Check the live slot, conversation, assignment and Work ID. Use the linked UUID if supplied, or the displayed Work ID where the installed tool supports it. Read `handoffNote` in full when flagged for separate retrieval. For a clipped assignment use `current_chat` with `field:"assignmentBrief"`, slot `revision` and `bodyOffset:0` when supported. Request `context_for_task` for that work, initially without a query when explicit links already identify the task. Inspect rules, omissions and supersession. Retrieve missing instructions at their current revision. An earlier delivery may belong to a different assignment on the same slot. Use the live Work ID and handoff to distinguish the assigned part from a later experiment.

If one entity occurs directly and via Knowledge, preserve both paths and fetch its model once per ID and revision. Use matching `linkedArchitecture[].sources` directly. If a desired anchor is omitted, use `architecture_relationships` on the component ID with `targetKind=source`. For a known Knowledge entry, document or section, use the corresponding supported `subjectKind`. Follow the returned source coordinates into `read_source`. When a page of source relationships returns `nextOffset`, pass it as `offset` with the original `generation`, component ID and filters. Stop when the required evidence is found. If the generation changes, restart the affected lookup. Work links expressed only in prose can require a second search.

On a subsequent check within the same grant, reuse `knownPacketRevision` with the same task, query and budget if supported. Retain the prior data on `unchanged`. Replace changed fields and drop removed ones. A full packet supersedes saved fields. Tight budgets may omit the revision. Do not retry for a token unless another check is worthwhile. A successor starts with its own live scope.

For a clipped task summary use `assigned_work` on a worker connection. For a known record use `get_knowledge({"id":"<UUID>","revision":"<revision>","bodyOffset":0})` and read `body`. This works when the client lists only parameter names. Omit `field` on that route. Omitting both field and offset requests metadata. Only use a field value confirmed by the active schema. If links are clipped, target a distinctive phrase or UUID in the packet query.

## Choose a short route

| Question | First operation | Follow only as needed |
| --- | --- | --- |
| Find a diagram by title | `search_project` with `domains=["contentBlocks"]` | Use the hit's parent `id`, `revision`, `documentId` when present, `blockId` and `blockRevision` in `read_content_blocks` with `view="source"`. |
| Find a block within a selected document | `read_content_blocks` with `documentId` and `query` | Here `parentId` and `parentRevision` identify the section. The hit's own `id` and `revision` identify the block. |
| Read a section or a table | `get_document_section` with `documentId`, section `id`, `revision` and `bodyOffset:0` returns the text in `value`. | If a table adds needed evidence, use `read_content_blocks` with the parent IDs and revision, `blockId`, `blockRevision` and `view:"data"`. Omit the view for descriptors. Skip repeated observations already verified in a register. |
| Find one register result | Use `query_register({"columnNames":["Case","Expected result"],"query":"C-12"})` when this client exposes `columnNames` and you know the headings. Otherwise map `shared_register_info().items` names to IDs and pass `columnIds`. | Verify the key exactly. Read a truncated cell by its returned IDs. |
| Follow a binding after a rename | In `linkedArchitecture`, read the caller’s narrowest relevant source first. If `sourcesOmitted` is true, use `architecture_relationships({"id":"<component UUID>","targetKind":"source","generation":"<current scan>"})` where supported. | Read the import, re-export or receiver and confirm the declaration. Check a second consumer before retiring the old link. |
| A caller or implementation is missing from the links | Use `search_repository` with explicit `kind="symbols"` for a declaration, `"calls"` for a call or `"imports"` for a module specifier, plus the known `path`, `query` and `generation`. | Verify the returned source bytes. On `no-text-index`, another text query on the same file will not supply syntax evidence. |
| Check whether a direction still applies | `decision_links` on the cited decision | Follow visible successors and read their rationale. Missing visibility is an open question. |

## Compare approaches

Hold the question, fixture revision, visible records and required answer constant. Count actual MCP tool calls and UTF-8 result text bytes. State whether session setup, retries, errors, images and local operations are included. Keep a separate count of human interventions. Keep tool names and sizes, omit source bodies and secrets. Compare the returned artifact or typed value before comparing cost. Treat time from one local run as descriptive.

For a succession drill use isolated simulated slots. Hand off a busy assignment, start a fresh client with successor scope and recover the same assignment, relevant constraint and next action without the previous transcript. Check that the old grant is rejected. A free slot, a delivery outcome and the work status are independent. Distinguish simulated clients from independent agents and a saved handoff from confirmed human receipt.
