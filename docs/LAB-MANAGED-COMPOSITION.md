# Managed composition in Lab

Source ownership and update policy are independent. An executable library owner can declare `component.lockImports: true` and opt into the existing `autoUpdateConsumers` policy. A consumer imports that exact source revision with the existing `import` operation; the resulting directory is protected from consumer writes, renames, deletions and manifest-only detachment. Existing legacy imports retain their former behavior until explicitly adopted.

```json
{"op":"import","fromId":"<published library UUID>","fromRevision":"1","into":"shared/shell","locked":true,"updatePolicy":"follow"}
```

A managed consumer keeps an exact historical root. `follow` receives coordinated library updates; `pinned` retains the saved revision. `setLibraryPolicy` takes `into` and `updatePolicy`; adopting an existing import requires byte-identical source, and returning to follow catches up to the current saved owner atomically. Use a local module, props or slots for overrides; never patch imported source. No new development or execution approval gate is introduced.

The source reader and unique element resolver expose `sourceOwner` for ownership-aware authoring. Lock protects the imported source directory, not interaction in the preview and not an additional access permission. Historical snapshots remain reproducible. A library update still fails transactionally on divergent legacy imports or conflicting package versions.

## Reusable application shell and section studies

Create the shell once in a project using `edit_prototype_source` with `template:"shared-shell"` and a fresh UUID/request ID. Its default canonical key is `component.architect.shell`, and the template publishes an executable `SharedShell` component with automatic managed imports. Its preview uses the existing Architect shell/navigation controls and synthetic data; it is not the installed application's UI.

Create a new screen using `template:"shared-screen"`. Core resolves the current canonical shell in that project, imports it under `shared/shell` with `locked:true` and `updatePolicy:"follow"`, and merges exact dependencies. A missing or incompatible shell is reported explicitly. A section owns `src/screen.tsx` (tab definitions, content and overrides) and `src/main.tsx` (local state). The shared package owns chrome, tab geometry, status and notifications. For example, change the section's `overrides` to `{tabHeight:48}` to study a local height; remove the property to inherit again. A shell update changes the common default without rewriting that file. Arbitrary code alternatives remain ordinary local compositions.

The template supplies a starter shell from public production controls, not a reconstruction or publication of any user's private design studies. Existing studies must be migrated deliberately: import the actual approved shell as a managed component, reconnect the local page content and tab props to it, remove only superseded local chrome, compare rendering and preserve the original revision. The generic managed import API also works for other reusable component packages.

## Desktop supervision

Select an element with the existing picker. For a uniquely resolved locked element, Design Information identifies its source path and owner revision and opens the owner design. Managed imports are also listed under Shared source with explicit Pin revision / Follow updates controls. The existing source reference is still copied for MCP. Override authoring uses the section's own source and declared slots; the desktop does not invent an arbitrary patch from an element selection.
