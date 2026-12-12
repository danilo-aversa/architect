# Knowledge and changes

Use search_knowledge with a targeted query (usually five hits). Check each hit’s truncatedFields for shortened text. A detailOnRequest pointer omits fields. Use get_knowledge with the hit’s id and revision for exact metadata. Page search_knowledge and standing_rules with nextCursor and the same filters. If the cursor expires, restart that listing. For a retrospective, use search_knowledge with occurredFrom or occurredThrough (inclusive YYYY-MM-DD). With a date bound an empty query lists the visible Events in occurrence order. Use occurredOn for the event date.

For a known record use its ID. When searching by title, confirm the record against the work link or other identifying context. Two records can have the same title. A match in a historical paragraph can contain all the title words. To read the opening use the verified ID, revision and `bodyOffset:0`. For a passage, follow the hit’s offset, including on `detailOnRequest`.

For a known section on clients exposing `heading`, try `get_knowledge({"id":"…","revision":"3","heading":"Limits"})`. For a Markdown heading inside a shared document section, use `get_document_section` with its `documentId`, section `id`, revision and heading. Match the exact, unique heading text without the markup. Read `value`, including subheadings, until `nextOffset` is null. Keep the same IDs, heading and revision on each page. Use absolute UTF-8 byte offsets. The end of this section is `sectionEndByte`, which can precede `totalBytes`.

If the heading repeats, resolve a unique parent or read by a verified body offset without the heading. A line inside a fenced example is literal. On a revision change discard partial text and resolve the intended revision again. Reserve a negative offset for an ordinary field window.

With a pinned revision on clients supporting signed offsets, `bodyOffset:-512` selects the last 512 UTF-8 bytes and includes a character crossing the boundary. For a known closing section verify the heading, full paragraph and end of the field. If clipped, widen once or read the field from zero. Use a full read first for a short record or an unfamiliar layout. A missing heading in a partial window proves nothing about earlier text.

Without `field`, read `body` and any display metadata that fits. Nonzero windows omit the summary. Use `field` set to title, summary or body for text alone in `value`, selecting only fields offered by the client. Continue with the absolute `nextOffset` as `bodyOffset` and the same revision and field. Refresh stale metadata. Repeat the search only to relocate a passage. The response budget includes JSON escaping and metadata (6,144 bytes by default, up to 32,768). Measure tokens separately.

## Follow a decision

For Decisions, `supersededBy` points to a visible replacement. A small search hit may omit it. Use `search_knowledge` with `hasVisibleSuccessor=true` to find Decisions with a shared replacement or `false` for those without one. `decision_links(followSuccessors=true)` follows active visible links in order. Continue from `nextFromId` until null. Restart from the original UUID if `changeCursor` changes. The last visible successor may include its complete summary and provenance. For more detail, call `get_knowledge` at that ID and revision. Use the original ID if the path is empty. Private, archived and corrected links end the visible path. Ordinary `decision_links` shows immediate links and corrections.

When retaining several decisions, remember the visible successor IDs used by each displayed entry. A successor rename can change the displayed title while the predecessor revision stays fixed. On a scoped change, refresh affected entries even if only the linked ID changed. Drop withdrawn links, respect current visibility and rebuild dependencies after a restore or scope change. For one question, follow the cited link directly.

Event reads include `occurredOn`, an authored date distinct from `updatedAt`. For a shared Event imported from GitHub, pass its UUID as `eventId` to `get_github_observation` to recover the exact cached source in the granted repository, even after editorial changes.

## Resume a scoped feed

Save resumeCursor and use it as since in knowledge_changes. If a small overview budget omits resumeCursor, increase the budget or start a scoped feed with since="start". A filesystem copy accepts checkpoints from its shared history and rejects checkpoints created after the copies diverge. After a history change, import, restore or project switch, recover an expired cursor by replaying with since="start". Discard pointers from the former store when rebuilding. Upgrading a build 161 workspace requires one replay of a saved scoped cursor. Numeric changeCursor remains available for legacy clients and only identifies a sequence within one store.

For a handover that needs only the last change per record, set latestPerRecord to true. Only if the client exposes it, set includeSummaries=true to read titles and summaries for the current shared revisions in the same page. Without summaries, or on detailOnRequest, retrieve only needed entries by ID and revision. If summaryUnavailable is notCurrent, refresh from a later interval. A removed item clears its saved pointer. While hasMore is true, use nextSince and keep until and the selected mode fixed. When hasMore is false, save nextSince for the next polling round.

To compare a record, call get_knowledge with its id, current revision and previous sinceRevision. Read bodyDiff, continuing at nextOffset with diffOffset and the same two revisions. An empty diff only means the body text is unchanged. For structured block changes use read_content_blocks with sinceRevision.

On supported clients the first page includes metadataChanges for changed fields, with their current values. For a Decision, supersededBy describes the current visible successor. A null value means no successor is visible. Use decision_links to follow the chain. For detailOnRequest, very small budgets or older runtimes, read the current metadata separately.
