# Project intelligence

Open **Knowledge → Knowledge actions → Project intelligence** or **Settings → Permissions and transport → Project intelligence**. Search by technical name, classification or alias, select a result and open Classification to assign domain, role, logical ID, tags or aliases. Metadata and semantic annotations are shared project information. Never put secrets in them. Visibility of the linked objects still applies. Use Check model for coverage gaps, Related items for direct links and Explore impact for up to three hops. Selecting an item makes it the new center.

In Manage collections, share a folder and each of its parents to make that branch available. Sharing a folder does not share its records. In a decision, opt into sharing the rationale or correction independently. Older local reasons stay local. For a partial replacement, keep the parent decision as historical context, extract atomic rules with explicit scope, reference the source, then replace only the applicable rule. Never mark the original decision entirely superseded for a narrower change.

Plan supports a declared external block on an open unclaimed task. Set its cause and resumption condition. Explain the resolution when clearing it. The technical prerequisite indicator remains independent of this block. A Ready task never authorizes code execution. A criterion can specify an exact scope such as a component, candidate, dataset and environment. Record separate criteria for independently evaluated scopes. A matching scope is required in addition to the existing revision, subject and evidence checks.

## MCP contract

Use the current general Local or Remote connection. Compare tools/list with project_overview().access.intelligence. Ask project_query for view capabilities once per grant. It describes architect-project/1, enabled domains, architecture constraints and mutation fields. A missing tool can indicate an old client catalog. An ACCESS_DENIED response indicates an operation outside the grant. An empty visible query cannot establish that a private object exists. Do not retry on a different connection to widen scope. Worker connections retain the assignment-specific tools.

### Reads

- collections returns shared folder IDs, names, parent IDs, paths, depth, direct records, total descendants' records and the global unfiled count. With collectionId it includes the root and children, or the full branch with recursive. Sibling names use SQLite NOCASE. The limit is 256 folders and six levels. A collision, cycle, excessive depth or missing parent fails.
- records accepts ids, query, collectionId, recursive, unfiled, kind, provenance, superseded, archived and detail. Folder movement uses placementRevision, starting at string 0. Hidden placements omit both placement fields. Archived record lookup requires Knowledge write access. For long passages use get_knowledge with a pinned revision and byte offset.
- decisions with id returns incoming and outgoing succession, dates, corrections and shared rationale. Use followSuccessors for the current visible chain. Include superseded in records to locate historical decisions. Use links or impact for reverse references.
- search combines query, ids, domain, kind, tags (all UUIDs), metadata (exact scalar matches), provenance, status, since and until (ISO timestamps), collectionId and recursive, linked, relation and relatedTo (domain:UUID). Prefer records for body text and search_project for the indexed repository, document passages and provider observations. Aliases are project-authored synonyms, including translations. Results distinguish superseded decisions.
- links accepts domain and id or edge ids. Use origin, direction in/out, relation and detail to restrict results. Endpoints are domain:UUID. Native architecture, decision, Plan and work reference edges retain their original owner. Archived queries address links whose endpoints remain accessible. Native desktop rationales are not automatically published.
- context, path and impact take a root domain and id. path adds targetKind and targetId. Depth defaults to 2 with a maximum of 6. The traversal emits each object once with incoming shortest-path references, up to 12 references per row. moreLinks directs callers to links. The 2,000-vertex frontier and depth bound set truncated. Restart at a boundary to continue. Only declared edges, explicit references and native facts justify graph traversal. Review indirect effects before changing anything.
- handoff uses the current plan's next task unless id is supplied. Inspect plan.next and operationalState before taking work. Use context_for_task for targeted lexical matches, repository evidence and rules, next_work for ownership and project_status for execution details. An unplanned project or a plan requiring an action may return just its orientation.
- audit accepts domain, id, ids or filters. Results are derived from visible data. Isolated objects are informational. Use metadata.standalone=true to document an intentional exception. Metadata roles risk and validation, severity, version and contractVersion enable additional checks. Review possible duplicates and conflicts with a human or design agent. Never treat a missing link as proof of a product defect.
- Page with the same arguments and offset=nextOffset until null. For snapshot-bearing reads echo revision as snapshot on continued pages. Use fields for selected columns. The response budget includes the MCP result envelope, defaults to 6144 and is capped at 32768 bytes. A record too large for the first page requires a larger budget or fewer fields. For a rough token estimate divide serialized bytes by four. This is not a provider usage measurement.
- Supply knownRevision only for a fully collected matching packet. context also accepts known mapping domain:UUID to the pin from a previous packet. alreadyKnown counts omitted objects. domains and kinds restrict returned objects and priority orders domains at equal depth. Permission and source boundaries are applied before traversal.

### Changes

Read changes with budgetBytes 32768. Retain the first page's scope and hashes, then page using snapshot=revision. Each row is [bucket, key, fingerprint]. Stage all returned rows before replacing the listed buckets, including empty replacements. Compare keys within each replacement for removals and changed fingerprints. Unaffected buckets are retained. Pass the original scope and hashes on all pages of a delta. Send knownRevision for the cheap unchanged response. A changed snapshot requires restarting from the last fully applied manifest. reset invalidates all prior entries. Keep manifests separate by project, transport, permission profile and session. Revocation means discard the associated context immediately. The feed consolidates changes to current visible state and does not provide an event-by-event history. Continue using the Knowledge cursor for authored chronology.

### Edits

Use project_edit with a fresh requestId UUID and 1–100 operations. Provide client-generated stable UUIDs and current string revisions. Atomic is the default. preview runs all validations and rolls back. independent uses per-item savepoints and returns errors with their indices. Retry a lost reply only with the same request ID, scope and intent. A replay confirms the original commit and returns failedIndices. Read current revisions before continuing. On a conflict, read the affected items again, reconcile and submit a fresh request.

Example with existing shared records and revisions obtained from records:

```json
{
 "requestId":"c5bfd0e1-e398-4645-9d8b-09ffc525d60b",
 "operations":[
  {"op":"collection.save","id":"a11f1a86-19d1-45c4-80c9-a75d716726a0","name":"Security","parentId":null},
  {"op":"note.move","id":"817f7410-82e1-4f70-a551-cbb0de079547","revision":"0","collectionId":"a11f1a86-19d1-45c4-80c9-a75d716726a0"},
  {"op":"classify","domain":"note","id":"817f7410-82e1-4f70-a551-cbb0de079547","revision":"0","metadata":{"logicalId":"SEC-042","domain":"Security","validation":"Pending"}}
 ]
}
```

Only empty leaf collections may be removed. Moving a record never increments its content revision. Use null collectionId to unfile it. Decision edits require both current revisions and a fresh linkId for supersession. Correct an old link by its original ID, then replace it with a new link using the resulting endpoint revisions.

Use tag.save to create or rename a vocabulary entry. tag.merge redirects associations and tag.remove removes them. classify uses classificationRevision as revision. tags and aliases replace their arrays. metadata is a patch with null removing a property. Start new classifications at revision 0. For cross-domain links use link.create with fromKind, fromId, relation, targetKind and targetId. Add scope, rationale and provenance when relevant. link.update changes annotations at a pinned revision. For native entity relationships use edge.create. Use plan_update for operational dependencies. Evidence is linked to its criterion and candidate. Source anchors and GitHub observations remain under their existing attachment permissions. Use register tools for individual cells.

## Storage and recovery

Back up the workspace before updating. Schema 27 adds separate tables for sharing preferences, annotations, semantic links, vocabulary and request fingerprints. Existing IDs and histories are unchanged. Project packages carry these tables and older packages start with empty annotations. JSON export includes authored information. Markdown ZIP transfers text only. Restore into a new workspace and reopen with a compatible Core. Never downgrade a migrated workspace in place. Discard old client cursors after restore.

For reproducible local examples see scripts/project-intelligence.mjs, scripts/execution-mcp.mjs and scripts/project-intelligence-benchmark.mjs. The benchmark compares old and new tool paths on the same local dataset. Use --large for the second profile.


## Reference run (local debug binaries)

Two deterministic workload shapes use fresh random IDs. Each Knowledge record has one kind. The medium set contains 100 requirements, 50 decisions and 200 glossary entries. The large set contains 1,000 requirements, 500 decisions and 1,000 glossary entries. Architecture entities, links, tasks and dependencies are separate counts (100/500/50/100 and 1,000/10,000/500/2,000). Setup via project_edit and plan_update took 16 calls and 782 ms on medium, 215 calls and 31,887 ms on large.

| Operation | Existing tool calls | New calls | Existing request + response bytes | New request + response bytes | Existing / new elapsed ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| 100 record revisions, medium | 100 | 1 | 8200 + 33600 | 4028 + 7002 | 1659 / 14 |
| 500 architecture links, medium | 100 | 5 | 12600 + 177000 | 20140 + 117260 | 847 / 107 |
| 100 record revisions, large | 100 | 1 | 8200 + 33600 | 4028 + 7002 | 1654 / 49 |
| 1,000 architecture links, large | 100 | 10 | 12600 + 337500 | 40280 + 234520 | 2503 / 766 |
| Seven search cases, large | 7 | 7 | 534 + 2798 | 765 + 4358 | 69 / 1447 |
| First context page / unchanged revision, large | 1 | 1 | 158 + 31346 | 209 + 125 | 561 / 331 |

The comparison uses get_knowledge and architecture_relationships versus batched selected fields and pinned edge IDs. The new path presumes IDs are known. Both paths checked the same IDs and revisions. The last row compares a cold page to a repeat on the new protocol. A seven-query set checks exact ID, accents, case conventions, separators, logical ID and an authored translation. The expected item ranked first in 2/7 legacy and 7/7 extended searches on both profiles. Some new fields do not exist on the legacy path. Use narrow Knowledge search for ordinary lexical queries. These are local observations, not universal precision claims.

In the five-source overlap sample the old responses repeated 20/40 targets on medium/large respectively. A single projected read of the already-known IDs returned the unique targets without repeats. This excludes discovery of those IDs. Traversal also checks that no domain/ID pair repeats in the measured page. A changed scope requires refetching. One large context page used about 7,876 estimated tokens and the unchanged exchange about 84, using four bytes per token. This does not measure model billing. The Node driver used 343/796 ms CPU and 63,652/95,772 KiB peak RSS respectively. These counters exclude child processes. Each successful run needed zero manual corrections.
