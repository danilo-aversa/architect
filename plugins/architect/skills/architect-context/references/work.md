# Work context

Use context_for_task with the UUID or displayed Work ID (e.g. W-0001) in the connected project for a compact startup packet when useful; optionally supply a focused query. It prioritizes applicable standing rules and explicit authored relations, then lexical hits in enabled domains, under one aggregate budget. For only the authored architecture relations, pass architectureOffset=0 and follow nextOffset. After a packet with linkedMore, continue at the length of linkedArchitecture if linksOmitted is false, or start at zero if links were omitted. viaKnowledgeId identifies an indirect relation. A bound worker can request only an assigned Work Item. Use current_chat for assignment/delivery excerpts and named field windows, and follow stable references rather than treating the packet as exhaustive. rulesStatus indicates whether all applicable visible rule pointers fit. If pointers are incomplete, use standing_rules with the returned ruleArea. Follow relevant pointers to their complete bodies by ID and revision. Do not equate excerpts or an omitted page with a complete rule set.

For a missing task excerpt or a field named in `work.truncatedFields`, read the needed `nextAction`, `objective` or `title` with `get_work_item` at that revision. Use `assigned_work` for a worker's own assignment. When advertised, read `owner`, `area` or `links` directly. For slot details such as a label or role use a named field on the permitted chat getter. Continue from `nextOffset` as `bodyOffset` with the same revision.

A task packet lists visible Work links in authored order within each group. To find a specific note or shared section, pass its UUID, title or a distinctive phrase as `query`. The first search hit among those links gets priority when it fits. If `linksOmitted` is true, the packet shows a subset. Increase the budget or read the Work links for the rest.

Use the ID, revision and any UTF-8 `bodyOffset` in `linkedKnowledge` with `get_knowledge`. Request a specific `field` for entries in `truncatedFields`. For a section in `linkedDocuments`, pass the same fields and `documentId` to `get_document_section`.

Linked components can include the originating Knowledge ID and current source anchors under the repository grant. A bound worker can also receive its assignment excerpt and the latest slot delivery when it concerns this Work Item. Follow `supersededBy` when present. For impact, use `architecture_relationships` with `subjectKind=note` and the visible Knowledge ID to find directly linked components. Use the existing Knowledge `kind` filter for targeted searches.

- Work and chat context: list_work_items, get_work_item, list_chat_slots, get_chat_slot. These are available only with explicit collaboration sharing; they are read-only. Request a named detail field and exact revision for longer text instead of expanding all records.

For a conversation-bound worker, current_chat is the preferred first call; retrieve only its active linked work and named detail fields. Direction may use explicit save_work_item/reserve_chat tools. A grant is a configured capability, not automatic conversation identity.

## Reuse a packet

Send the saved `packetRevision` as `knownPacketRevision` for the same task, query and budget. Keep saved fields on `unchanged`. On `changed`, replace the listed fields and delete keys in `removed`. Save the new packet revision. A full packet replaces the previous view. Small budgets may return a revision that supports an unchanged receipt and a full refresh on change, or omit the revision when the visible content fills the budget. For explicit document or section references, follow the scoped ID, revision and any bodyOffset in linkedDocuments. Use domain-specific continuations for omitted results.

Even on `unchanged`, Knowledge may have advanced. Use a returned `resumeCursor` as `since` to watch future changes. To catch up from a saved feed position, keep it as `since` and use the packet’s `resumeCursor` as `until`. Advance the saved feed position only after reading all pages. If the cursor is absent, request a larger packet or continue from the saved feed position.

If the connected client omits `knownPacketRevision` or the GitHub observation `field` parameter, use the available full packet or basic observation. For a registered custom Remote connection, its owner can refresh the existing MCP connection in ChatGPT Plugins and inspect the tool fields in a new chat. [Refresh metadata](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt#refresh-metadata)
