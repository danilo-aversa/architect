# Acquire an executable interface

Start in an isolated Architect project. Attach and scan the repository, then enable Repository sharing and Architecture read/write on the same connection. Enable Lab previews and captures for visual inspection. A source acquisition copies reachable browser code into that project's revision history. Anyone with access to the saved source can subsequently read it, even when the repository is offline. Only share source suitable for that project. No target build script, package installer, preload or server is run.

## Import and inspect

1. Read `repository_overview` for the current `generation`. Call `acquire_prototype` with `operation: "discover"` and that generation. The first entry is the suggested application. Nested documentation, tests, fixtures and generated reports rank below application entries. Pass `entry` explicitly to choose another application.
2. Call `acquire_prototype` with a new UUID for the design and a distinct UUID for the request. Omit `entry` for automatic selection. Reuse an identical request on transport retry.
3. Open the saved application in **Lab → Design gallery**. Read `architect-acquisition.json` through `read_prototype_source` at the returned revision for observed files, original SHA-256 values, imports, component and screen candidates, styles, missing resources and fixture adapter. Screen names and exports are syntax observations. Verify their behavior in the guest.
4. Use `ui_source_preview` with `operation: "status"`, then `"capture"` or `"inspect"`. Check the image, interactions and quality findings. Select a named profile in **Design scenario** or use its ID as `scenario` on `ui_source_preview`. For example, an imported Praxis design supports `"scenario": "lesson"`. F1 copies an element reference that `resolve_prototype_element` maps to the acquired source range. For acquired React lists the offline JSX runtime reuses simple string or numeric keys from annotated DOM nodes as instance identifiers. Existing authored identifiers and labels take precedence. Keys on components without a keyed DOM node and duplicate keys across groups may still need an explicit `data-architect-instance`.
5. Edit any browser source, including custom components, animation, routes, fixture logic or CSS, with `edit_prototype_source`. Use the observed revision and file hash for patches. Compare captures with the same viewport, theme, scenario and interaction recipe via `ui_compare`. The presentation's live capture includes the current user state.

Example request with illustrative identifiers follows.

```json
{
  "operation": "import",
  "generation": "eb16ac99-deab-45a6-bf86-826d30b34d63",
  "id": "efae96b2-a0af-49b7-89ec-50507bf60e43",
  "requestId": "65f9b9f4-02e4-4d8e-9020-e624194770c7",
  "name": "Interface study",
  "entry": "apps/desktop/renderer/index.html"
}
```

## Responsive verification

Read `ui_list.sourceViewports` before using `ui_source_preview`. The 390x844 preset measures a portrait CSS layout in Chromium at scale 1. It does not emulate phone hardware, touch or a mobile user agent. The existing `viewports` list applies to the installed desktop screens. Use the same dimensions, recipe and theme when comparing two revisions.

Acquired captures pass the selected theme to the generated fixture unless a preview parameter overrides it. They wait for generated navigation, fonts and short finite transitions before diagnostics. This wait is bounded and confined to isolated evidence. Live playback and live capture retain the user's current frame. When studying Architect itself, compare a matching native `ui_capture` with `ui_source_preview` using `ui_compare`. Check the exact pixel count and review any difference against the actual screens.

## Source, fixtures and the library

The importer follows local HTML resources, inline script and style blocks, CSS URLs, responsive image candidates, literal JSX media attributes, static and literal dynamic imports, re-exports, indexed path aliases with one candidate and literal Vite module glob calls. Literal fetch requests for JSON, SVG, CSV and text files are treated as document resources. The browser resolves these paths relative to its page. For modules used from multiple HTML pages, check relative URLs on each page. The browser compiler uses pinned offline dependencies. React projects currently use Architect's React and ReactDOM versions. A project may need a compatible dependency supplied as source. Arbitrary computed imports, framework plugins and packages absent from the offline runtime can require adaptation. Review `missing`, dynamic references and build status.

The shared inventory is limited to indexed UTF-8 files up to 1 MiB each. Acquisition is bounded to 768 source files and 24 MiB. Ignored files, unindexed vendor directories and private binary files are outside repository sharing. SVG and embedded assets travel with source. Architect's bundled texture is reused on a hash match. Font packages and the QR encoder are pinned in the installer. Both CSS imports and TypeScript side-effect imports use the same local font catalogue in `scripts/prototype-fonts.json`. Unavailable weights are reported as missing. Other binary assets can be added to the saved design via source upload. No live credential, environment file or host network is supplied.

`architect-fixture.js` and `architect-preview.json` are ordinary editable prototype files. For a generic browser app the importer creates an editable, in-memory collection for each observed root-relative fetch endpoint. GET reads the collection or a record, POST adds one, PUT and PATCH edit by ID, and DELETE removes by ID. Known user and product paths get additional sample fields. The Empty and Service unavailable scenarios exercise empty lists and HTTP 503 responses. Reloading clears all changes. Tailor the sample shape to the actual API when needed. Query filtering, authentication and arbitrary computed endpoints need custom fixture code. Architect reuses the Lab's synthetic desktop API. Praxis simulates storage, appearance, a course catalogue, curriculum, lesson reader, assessments and attempt history. Its study progress is confined to the current page. Session Companion uses its own browser diagnostic backend and a seeded example library on an isolated origin. These adapters exercise selected journeys. File dialogs, server writes and connected sessions have no privileged backend.

No registration is needed for components within the application. To share a module, call `acquire_prototype` with `operation: "publish"`, a fresh design ID and request ID, the repository generation, module `entry` and optional exported `component`. The resulting Design Library source contract lists the module exports. Adjust the editable preview props for components requiring context. Consumers can copy a pinned library revision with the existing source `import` operation.

## Refresh and refactor

After a desktop rescan, send `operation: "refresh"` with the new generation, existing ID, exact current design revision and a new request ID. The importer validates file fingerprints and reuses analysis for unchanged files. The first refresh after an analyzer upgrade recomputes syntax facts so older designs benefit from newly recognized resources. It merges disjoint line edits against the previous imported copy. An unchanged graph creates no revision. Overlapping edits, source removal with outstanding design edits and new-file collisions return `saved: false` with conflict paths. Resolve those in the design using source editing before retrying. Keep the report and `.acquired/*.base` files intact. They keep the annotated baseline in the same revision store and are excluded from guest builds. Restore and export carry the same data.

To export only reviewed files, call `operation: "diff"` with the current generation, ID, exact revision and `approvedPaths` listing repository-relative paths. Concatenate `diff` chunks in order using `nextOffset` as `offset` until null. Keep the same selection and verify the returned SHA-256 against UTF-8 bytes. The patch excludes generated picker annotations and fixture files. Changed or stale repository bytes require a refresh first. The operation covers acquired text edits and deletions as well as approved new text files present in the selected design revision. To extract a component, list both the modified caller and the new module. New files are exported as create-only Git changes. The shared index is checked for file and directory collisions, including ASCII case differences. Unindexed files can still exist in a checkout. Generated fixture files, baseline metadata and binary changes stay outside the patch. Check the patch with `git apply --check` in a disposable checkout. Architect never applies changes to the software.

## Reproduce

Build the Core and desktop, then run `node scripts/acquisition-compiler.cjs` to verify the installed stylesheet catalogue and `node scripts/acquisition-mcp.mjs` to test grant boundaries, source changes, preservation and diff export. Run `node scripts/acquisition-installed.mjs` from the Architect checkout for the desktop journey. Supply a local source root as the first argument for another application. Use `node scripts/acquisition-installed.mjs --browser-example` to generate a disposable multi-page application and exercise inline modules, responsive SVGs, data requests, CRUD interactions, service failure, live refresh and diff export. Set `ARCHITECT_SMOKE_APP_DIR` to test a packaged build. Use a disposable `RUNNER_TEMP` outside AppData. No active workspace, user prototype or target source is edited.
