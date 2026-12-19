# Organize Library and Designs

Use the current project and connection. Read `project_query` with `{"view":"lab","profile":"guide"}` for the supported operations. If this view is unavailable, check the Desktop version and architecture permissions. A missing view does not imply an empty project.

## Find existing work

Query `{"view":"lab","profile":"library"}` for components and `{"view":"lab","profile":"designs"}` for screens and studies. Use `query` to match names, canonical keys or tags, or `tags` for tag names. Follow `nextOffset` as `offset`. Read the unfiltered index to resolve parents and sibling order before moving things. A folder has a `folder` name. A null or absent `parentId` means root.

Reuse existing components, folders, project tags and Foundations. Compare purpose, keys and usage before proposing a merge. `duplicateName` flags a candidate only. Prefer component families in Library and user journeys or product areas in Designs. Use tags for overlapping properties such as platform or accessibility. Keep existing naming conventions. Preserve favorites and manual order unless asked to change them. Suggest a short grouping plan before bulk changes. Avoid creating copies or reorganizing unrelated items.

## Apply an authorized change

Use `project_edit` with architecture write access and a fresh UUID `requestId`. Every operation includes `profile`, `id` and the current string `indexRevision` from that area's query. Increment the revision by one per Lab operation in that area within a batch. For example, to file an existing component, replace the placeholders in this operation.

```json
{"op":"lab.move","profile":"library","id":"<component UUID>","parentId":"<folder UUID>","indexRevision":"4"}
```

- `lab.folder` creates a folder with a fresh UUID, `name` and optional `parentId`.
- `lab.move` requires `parentId` (null for root). Optionally set one sibling anchor, `beforeId` or `afterId`. Stay within the same area.
- `lab.tags` replaces an item's tag names. Send `classificationRevision` and the complete `tags` array. Include existing tags when adding one.
- `lab.favorite` sets the boolean `favorite` on an item or folder.
- `lab.rename` takes `name`. `lab.duplicate` takes `newId` (fresh UUID) and `name` and copies a whole branch for folders. `lab.remove` lifts folder contents to the parent or archives an individual item. For these three operations on an item also pass its `revision`.

Use `mode: "preview"` for bulk or destructive edits, then apply only the approved scope. On a conflict, reread the affected index and recompute the change. Verify the resulting hierarchy, tags and order with a fresh query. To add a new component or screen, follow the authoring workflow in the main skill, then file its actual ID with `lab.move`.
