# Source prototypes

For visual edits, resolve [project Foundations](foundations.md) for the target screen and use the returned CSS variables and existing Library controls.

Reuse the active overview. `prototypeSource` reports format and granted read, write and preview access. Match optional operations against this client’s tool descriptions.

## Author and edit

1. For a new design call edit_prototype_source with caller-generated id and requestId UUIDs, a name, a canonical key, a manifest and an ordered operations batch. Use kind web-static for HTML/CSS/JS or web-module for a compiled entry. Example manifest: {"kind":"web-static","entry":"index.html","viewport":"responsive"}. The packaged React runtime works offline. For another approved browser ESM dependency, add its revisioned files under vendor/<package-name>/ with a package.json containing the exact name/version and browser export, and pin the version in dependencies. A put contains a relative path and text or hex bytes. The returned revision identifies the authoritative snapshot.

2. With read_prototype_source, omit path for manifest and paged tree. Supply path for one file, encoding utf8 or hex, offset and limit. Continue with the returned revision and nextOffset. Use budgetBytes to bound the complete MCP text result. Inspect the file hash before a patch. Patch startByte and endByte delimit a half-open UTF-8 byte range.

3. Commit multiple put, patch, rename, remove, copy or import operations together with the exact current revision. On a lost reply retry the same requestId and payload. On a conflict, read the current file ranges, reconcile the changes and submit a new requestId. For large assets, stage successive upload chunks by uploadId, totalBytes, full SHA-256, byte offset and hex, then commit a put referencing that uploadId. Cancel unused uploads. A restoreRevision creates a new revision from preserved source.

## Preview

For an interactive desktop review, open the saved design in Lab → Design Gallery. A committed edit updates the open preview. For build diagnostics or evidence, call ui_source_preview with the prototype ID, exact saved revision and operation status, capture, inspect or journey. Use ui_screenshot on the returned capture ID to examine pixels, ui_inspect for paged measurements and ui_compare for matching captures. Distinguish the requested source revision from the displayed or captured revision after a failed build.

Use only advertised features. Read `status` for named scenarios. If needed, read the optional architect-preview.json for dimensions, allowed combinations and defaults. Use a named `scenario` or prototype-defined string `parameters` mapped to architect.<key>. Check the resolved profile. Switching state never requires a source edit. Each capture starts fresh. Page `discover` with offset and limit to find real anchors and repeated instances. Replay up to 24 click, doubleClick, hover, scroll, fill, press, waitFor, assertVisible or assertText steps. Use a condition and timeoutMs with waitFor. Choose up to three one-based checkpoints. Stop at a failed receipt. Never send script, selectors or sensitive input.

Inspect `element` by anchor and optional instance. Distinguish exact and ancestor mapping, computed CSS and unknown origins. Compare only settled terminal states with matched profile, recipe, renderer, theme and dimensions. Retrieve PNGs and pixel bounds. Treat animated captures separately. Live sharing requires the user to send a capture to one chosen grant. Locally recorded recipes replay in isolation.

For source audits, call `ui_run_tests` with profile source and up to eight cases. Inspect summary coverage, built-in diagnostics, authored rules and unknowns separately. A zero count cannot establish visual quality. Use a findings group with `ui_screenshot` for a highlighted copy. Verify a correction on matching evidence without changing canonical rules unless authorized.

## Follow an element

For a reference copied with the presentation picker, call resolve_prototype_element. Check its revision, source path, byte range, hash and instance. Read the indicated range. For a requested change, edit the source and relevant CSS in one revision. Treat ambiguity, missing mappings and deleted anchors explicitly. Preserve semantic data-architect-id values when moving controls, and supply stable instance identities in lists.

After reorder or refresh, resolve the selection again and check the label, screen and instance. If a font or stylesheet import is unresolved, check the installed runtime and diagnostics before assuming support.

## Reuse and removal

Reuse shared source by explicitly publishing a source component, then importing its exact ID/revision to a vendor prefix. Each consumer retains its own pinned files. Use archive_architecture_entity for reversible removal. For a requested permanent deletion, use purge_prototype_source with the exact archived revision, or confirm=true with the exact active revision.

## Diagnose a client mismatch

Compare `project_overview.lab` and `ui_list.lab` with this client's actual tool inputs. Check grants, application commit, build, contract version, schema SHA-256 and analyzer. If the bridge exposes fields the client omits, refresh the existing app's tools in ChatGPT web app settings after launching the matching build. In Codex reload the existing connection. Keep grants and tunnel intact. Recheck a combined request with `parameters`, `steps` and `element`. A missing receipt is an unverified action. Distinguish client filtering, older host, permission denial, transport failure and build diagnostics.

### Coordinated executable library updates

When the installed `edit_prototype_source` schema offers `syncConsumers`, a published library component may be saved with `syncConsumers: true` to update all its active project consumers atomically, including transitive consumers. Supply the exact current revision and a fresh requestId. To synchronize without editing, omit operations. A component can persist `manifest.component.autoUpdateConsumers: true`; use `syncConsumers: false` for an exceptional isolated save. This policy is opt-in. The desktop Information panel exposes the manual update and automatic-update toggle. Read the returned consumer receipts and capture their relevant scenarios. A conflict aborts the transaction; reconcile rather than overwriting a locally edited import directory. Never confuse the update with approval or a production repository write.

Executable source snapshots are retained for 20 recent revisions plus the initial baseline and explicitly referenced historical revisions. Janitor removes only unreferenced excess history and unused source bytes; preserve important alternatives using a saved Study or a pinned project reference. An externally copied element link alone is not a permanent retention pin.
