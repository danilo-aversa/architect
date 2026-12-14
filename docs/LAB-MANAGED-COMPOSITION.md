# Managed composition in Lab

Source ownership and update policy are independent. An executable library owner can declare `component.lockImports: true` and opt into the existing `autoUpdateConsumers` policy. A consumer imports that exact source revision with the existing `import` operation; the resulting directory is protected from consumer writes, renames, deletions and manifest-only detachment. Existing legacy imports retain their former behavior until explicitly adopted.

```json
{"op":"import","fromId":"<published library UUID>","fromRevision":"1","into":"shared/shell","locked":true,"updatePolicy":"follow"}
```

A managed consumer keeps an exact historical root. `follow` receives coordinated library updates; `pinned` retains the saved revision. `setLibraryPolicy` takes `into` and `updatePolicy`; adopting an existing import requires byte-identical source, and returning to follow catches up to the current saved owner atomically. Use a local module, props or slots for overrides; never patch imported source. No new development or execution approval gate is introduced.

The source reader and unique element resolver expose `sourceOwner` for ownership-aware authoring. Lock protects the imported source directory, not interaction in the preview and not an additional access permission. Historical snapshots remain reproducible. A library update still fails transactionally on divergent legacy imports or conflicting package versions.
