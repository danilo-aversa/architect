# Acquire or refresh a design

Check for `acquire_prototype` on the active connection, repository sharing and Architecture read/write access. If the tool is absent, use available source reads for analysis and report that import is unavailable. Import persists reachable browser source in project history, even after repository access ends. Only copy source intended for that project.

Use only operations and fields present in the current client schema. A bridge with import support may lack plan, preview or handoff. If review requires an unavailable plan, leave the original intact and describe the limitation.

1. Pin the `generation` from `repository_overview`. Use `operation: "discover"` with that generation and check the suggested entry. Use `import` for an application or `publish` for a reusable module with an explicit `entry` and optional exported `component`. Supply a new design UUID in `id` and a separate UUID in `requestId`. Retry an identical request with the same IDs.

2. Read `architect-acquisition.json` with `read_prototype_source` at the returned revision. Check missing resources and simulated data. With Lab access use `ui_source_preview` to verify build status and exercise the intended flow. A fixture cannot establish live backend behavior.

3. After a rescan, use `plan` with the generation, existing ID and exact revision. Page with `planHash` and `offset`. Check production and annotated hashes, Git provenance, untracked files, generated exclusions and conflicts. Keep the report and `.acquired/*.base` intact. Resolve conflicts explicitly before retrying. Never infer a rename or apply a stale plan.

4. Use `preview` with that generation, revision, `planHash`, a new `candidateId` and a fresh `requestId`. Inspect the combined candidate with the original capture as baseline. For a requested refresh, use `refresh` on the original ID at the reviewed revision with the same hash and a fresh request ID. Confirm the saved revision.

5. For a reviewed patch, use `diff` with generation, ID, revision and explicit `approvedPaths`. Include `handoff: true` and optional settled `captureIds` from that grant and revision. Review remaining conflicts, anchors, token evidence and exclusions. Continue from `nextOffset` as `offset` with the same selection and verify the assembled UTF-8 diff against its SHA-256. Test with `git apply --check` in a disposable checkout. Export leaves the repository untouched.

After insertions or reordering, resolve F1 selections again on the saved revision. Repeated markup, simultaneous label changes and moves may need explicit stable IDs. Verify the intended instance before patching. Include a new text module and its caller together only when create-only export is supported. Check for local collisions. Review fixture, generated and binary exclusions separately.
