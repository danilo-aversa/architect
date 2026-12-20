# Lab

For running a project from its repository, diagnosing real instances or checking them against a design, see [Lab Runtime](RUNTIME.md).

## Executable prototypes

Open **Lab → Design gallery**, select a saved design and interact with it. A responsive source design uses the live CSS viewport. An explicitly fixed source artboard retains its reference size. The floating controls can be dragged using the grip, moved with its arrow keys, or reset with Home. Information shows the displayed revision, source, entry point, toolchain, viewport and scale. The picker defaults to F1 and can be reassigned in Settings → Keyboard shortcuts. Click a control to copy its source reference, or press Escape to cancel.

### Authoring through MCP

To import a repository, follow [Acquire an executable interface](LAB-SOURCE-ACQUISITION.md) for automatic entry discovery, fixtures, source refresh and reviewed patch export.

Create and update sources with `edit_prototype_source` under the selected project's architecture write grant. Provide a persistent UUID, a fresh request ID for each distinct commit, the expected revision on edits, and a batch of file operations. A template is optional. The installed templates are `architect-shell`, `dice-roller` and `field-notes`. The Shell includes an editable snapshot of the real shell modules, icons and styles plus local project and window-action fixtures. Its project switcher lives in `ui/ProjectSelector.tsx`. Edits affect the prototype's revision tree.

Use `read_prototype_source` to page a tree, read a file range or retrieve historical bytes. Resolve a copied `architect:element/…` reference using `resolve_prototype_element` in the same project. Edit the returned source file and its CSS using the saved hash and revision. The open viewer automatically rebuilds after a committed edit. A compiler error leaves the previous successful revision visible. Changes to linked stylesheets can apply in the running document, retaining React state. Changes that replace the document can reset in-memory JavaScript state. Compatible revisions restore the route, query, fragment and scroll position and retain origin-local persisted data.

For reusable components, publish a source manifest with a `component` contract and import a pinned source revision into each consumer. Components authored inside a single prototype need no Library registration. Existing native/external designs and saved reference images continue to use their original renderers.

### Runtime and storage

HTML, CSS, JS, TypeScript, JSX and TSX run locally. React and ReactDOM 19.1.1 and the bundled UI packages are available offline. Additional browser-ready ESM dependencies must be provided as pinned sources in the tree. Host package installation, package lifecycle hooks and arbitrary build configurations are outside this runtime. A browser feature such as WebGL depends on the available renderer and driver.

The software runs in a sandboxed Electron guest with project/prototype-scoped origin storage. An element's stable `data-architect-id` can carry an instance key via `data-architect-instance`. An unannotated canvas can identify its annotated container. An application can describe logical canvas hit regions with `data-architect-objects` and source mappings in its manifest. Lab inspection and capture operate on the exact committed source revision under the existing visual and architecture grants.

Authoritative source trees and deduplicated asset bytes are stored in the workspace database under the configured data directory. Backups and project packages carry those bytes and revisions. Compilation outputs are derived in memory. Archiving retains source history. **Information → Delete prototype** removes the source and its history after confirmation, respects existing references and schedules cleanup of that prototype's browser state. Janitor retries interrupted deletion cleanup and expires abandoned staged uploads. Shared content stays available while another saved revision references it.

On Windows, Lab uses a short browser storage directory under the configured cache. Architect moves the previous Lab partition at startup to retain IndexedDB and localStorage. Chromium can still fail to open IndexedDB if the full cache path exceeds Windows limits.

The Field Notes example includes IBM Plex Mono under the SIL Open Font License. Its license travels with the source tree in `fonts/OFL.txt`.

## Visual-first desktop catalogue

Selecting a registered Architect component renders its compiled shared React component with interactive local examples and the selected theme. Details are optional; the Concept view is an editable declarative simulation, not an implementation screenshot. Existing prototype data and historical evidence are retained. In Concept Studio the Native controls catalogue inserts explicitly supported shared controls (including real select, text area, switches and buttons) rather than inferring a generic placeholder from a component name. Other components remain inspectable as native specimens; legacy concept nodes without a binding are labelled as concept fallbacks. Pinned catalogue revisions are not a claim that the current executable contains a historical component implementation. The known full-application and individual screen prototype keys select actual current renderer screens, while unlinked prototypes remain explicitly conceptual. Current renderer screenshots carry the installed version, theme, dimensions and synthetic fixture provenance. Open live reference starts a separate sandboxed window with the same renderer and synthetic records; it has no production IPC, database, network or remote grant access. It permits navigating the fixture, not editing the real application or running project code. Full screen reference shows the actual captured image. The local visual reference does not require the MCP grant.

## Native Architect connection

The packaged desktop application includes an isolated native Electron visual Lab. It uses the actual installed renderer with deterministic synthetic fixture data, a separate sandboxed preload and non-persistent Chromium session. Native fixture captures use synthetic records. Executable prototype captures use the selected source revision in its own sandbox. Neither path grants access to the live desktop, arbitrary URLs or host credentials. The same fixture and DOM diagnostics engine are reused by the external Playwright harness.

Open **AI context → Local connection** or **Remote connection** and select **Enable Lab previews and captures** when enabling the existing grant. The existing MCP executable, configuration path and remote tunnel/app identity remain unchanged. After installing an updated desktop build, re-enable the grant and reconnect/refresh the existing client tool catalogue so it discovers the new methods. No second MCP registration is required. Conversation-specific worker grants do not currently expose the native Lab. Captures are scoped to a grant and cleared on revocation. They can be saved to the project catalogue only with independent Architecture write sharing.

| Tool | Purpose |
| --- | --- |
| ui_list | Discover the loaded Lab contract, available scenarios, themes, viewport sizes, capture IDs and current audit progress |
| ui_capture | Render one actual native fixture screen at the selected theme and viewport |
| ui_screenshot | Return the selected PNG as MCP image content, with provenance and fingerprint |
| ui_inspect | Read observed layout, accessibility and DOM diagnostic findings |
| ui_compare | Compare two matching captures by actual pixel differences |
| ui_run_tests | Start a quick or deep fixture-screen sweep |
| ui_cancel | Cancel the running capture or sweep |
| ui_attach_capture | Attach a managed PNG and observed diagnostics to an existing Prototype at its exact revision |

Use ui_list first; then ui_capture and ui_screenshot to view the actual rendered application. Use ui_inspect for diagnosis and ui_compare for matching captures. Poll ui_list during a sweep. A sweep inspects screenshots and DOM; it is not the full external Playwright interaction suite or aesthetic certification. Capture provenance identifies the installed application version, fixture scenario, dimensions, theme and date; it is not proof of a particular source commit. The user must install the desired build before using its renderer. Capture IDs are temporary; attach important evidence to a revisioned Prototype via ui_attach_capture. That operation checks the current project, independent write grant and exact revision, preserves authored model fields and emits the existing Architecture change event.

## Development and external audits

The optional external developer harness remains usable independently of the native Lab. It uses the existing Playwright fixture audit, and can read completed desktop audit reports. It does not inspect a user's open application or personal database. No arbitrary commands, selectors, URLs or project files are accepted over the Lab MCP.

## Capture and review

From the repository root with dependencies installed and renderer built:

- npm run test:ux:quick -- --scenario=ui-ux --theme=dark --viewport=1320x850
- npm run test:ux:quick
- npm run test:ux

The existing report output contains PNGs, a report.json, and a per-state .evidence.json manifest with source, commit (or local), timestamp, theme, viewport, bounded diagnostic observations and SHA-256 of the PNG. Keep each manifest beside its PNG. A finding is an observation, not a design decision or approval.

In Architect, open Lab, choose or create a Prototype, then open **Details**, use **Import implementation capture** and choose its .evidence.json. The passive importer checks the sibling PNG, fingerprint and size; the asset is stored via the existing managed image mechanism. Observations are appended without replacing authored decisions. Save the prototype to retain the evidence with the normal revision history; link it to the relevant Study or component via existing relationships. If the observations limit is reached, create a separate prototype. The UI currently imports one capture at a time, with an explicit local file picker.

## External stdio MCP

Example local client configuration (adapt the absolute paths):

    {
      "command": "node",
      "args": [
        "H:/source/architect/scripts/ux-lab-mcp.mjs",
        "--reports=H:/source/architect/artifacts/ux/quick"
      ]
    }

By default this server is read-only. Tools: ui_list, ui_inspect, ui_screenshot (MCP image content, bounded PNG), ui_compare (existing explicit-baseline result metadata). Configure --baseline=<directory> before an audit to enable comparison with an existing report. Add --allow-run only in a dedicated trusted development environment to enable ui_capture (predefined scenario, theme, viewport) and ui_run_tests (quick/deep fixture audit). Both replace report.json in the selected output directory; keep a copy of the previous report and images to retain history. Build the renderer before running. The client must support MCP image responses; the local stdio server is not automatically exposed to ChatGPT or any remote connector. Desktop reports can be inspected after the existing desktop harness has captured them, but the Lab does not remotely drive a live Electron session.

For remote deployment use a separately authenticated MCP transport configured by the operator. Do not expose the knowledge server or arbitrary shell access for UI testing. The external Lab has no Architect database credentials. Do not send sensitive screenshots to a remote service without explicit authorization.

## Saved prototype playback

With both the existing Lab preview grant and Architecture read sharing enabled, `ui_capture_prototype({id,revision,screen,theme,viewport})` renders only the selected declarative screen at an exact saved revision in the isolated Electron player. The resulting capture is tagged as a simulation (`electron-declarative-prototype`), not an application fixture or implementation screenshot. Use `ui_screenshot`, `ui_inspect` and `ui_compare` as before; compare identical prototype IDs/screens/themes/viewports. No live desktop capture or project source execution. Archived prototypes must be restored first.

Large prototype authoring uses `read_prototype` and `edit_prototype` on the existing Architecture grant; page reads and apply incremental batches at the returned revision. No screen or element quota is enforced.


### Bundled Architect screen library

In Lab, open Catalogue transfer and select Import Architect screen library. The import creates editable screen reconstructions and galleries of shared components for both themes. Reference images preserve the observed renderer with synthetic data. The bundled build identity distinguishes screen libraries across builds. Reimporting the same build preserves existing records and revisions.

## Project quality rules and evidence

Enable the existing Lab preview grant and Architecture read sharing. Use Architecture write sharing to create or revise a rule. The Lab snapshots the connected project's active rules when an opted-in capture or sweep starts. An Implemented UI Guideline with a `qualityRule` participates in runs. Planned, retired and archived records remain ordinary catalogue records.

Create a Guideline with `create_architecture_entity` and place the assertion under `model.ui.qualityRule`. The usual `get_architecture_entity` and exact-revision `update_architecture_entity` calls apply. This example expects the existing window controls on the Overview fixture.

```json
{
  "subtype": "Guideline",
  "key": "guideline.quality.titlebar",
  "provenance": "Declared",
  "qualityRule": {
    "version": 1,
    "severity": "error",
    "scope": {"scenario": "overview"},
    "assertion": {
      "kind": "count",
      "target": {"key": "window-controls"},
      "range": {"min": 1, "max": 1}
    }
  }
}
```

A target can match a registered adapter key, an exact role and accessible name, or a compiled component key. Supported checks include presence, absence, count, computed properties, property equality or difference between observed elements, geometry, built-in diagnostics and named journey steps. A property can also use `tokenKey` to read the current theme value from an Implemented Foundation token. Its revision is included in evidence. Scope may use scenario, stable design key, screen, state, theme or CSS viewport ranges. An exception requires a specific scope and a reason. Stable design keys preserve scope when a catalogue is transferred. Catalogue import keeps the existing Planned status for imported rules until they are explicitly put into use in the destination project.

| Rule family | Runtime observations |
| --- | --- |
| R01 selection treatment | Selected element, leading border or measured pseudo-element. Ambiguous decoration and focus treatment need review. |
| R02 window controls | Titlebar group, semantic controls, top and right alignment, footer duplicates. OS chrome outside the DOM is unavailable. |
| R03 theme location | Footer and Settings appearance targets. |
| R04 Gallery | Selected composition, fullscreen control and authoring controls in the ordinary view. |
| R05 Library | Compiled specimen and contextual authoring controls. |
| R06 operational actions | Visible icon and accessible name. Scope rules to operational controls and record exceptions for approved text actions. |
| R07 design contract | Runtime component identity and explicitly authored dimensions, computed colors, radius, gap or typography. The existing source contract lint validates shared UI imports and component use. |
| R08 chrome tabs | Active and inactive surfaces, neighboring content geometry and keyboard behavior. |
| R09 general diagnostics | Existing DOM layout and accessibility measurements. Incomplete contrast and unobserved checks stay unknown. |

Use `ui_capture`, `ui_capture_prototype` or `ui_run_tests` with `quality: true`. `ui_list` advertises supported named interaction journeys. A `journey` in `ui_capture` runs real inputs in the isolated fixture and collects evidence automatically. `ui_inspect` accepts the capture or quality sweep ID and a `view` of `summary`, `findings`, `rules` or `interactions`. Filter findings by rule, then use a group key for its occurrences. Use `offset` and `budgetBytes` for text pages. Findings refer to their screenshot by capture ID. Coverage includes how much was observed and whether evidence was truncated. A sweep reports execution errors and cancellation separately.

A summary marked `compact: true` retains the outcome counts, rule snapshot, project identity and coverage limits. Request the same summary with a larger `budgetBytes` for the full context and DOM counters. The budget includes escaping and the MCP result envelope. A missing required control carries its requested semantic target, with no fabricated coordinates. An unmeasured reference or a diagnostic skipped in a quick inspection yields `unknown`. A measured scope with no eligible hit targets yields `notApplicable`.

For color properties, equivalent hex and computed RGB/RGBA literals compare by channel, including alpha. An unresolved color expression yields `unknown` when no literal matches. The deep inspection includes visible media and design previews in its approximate occupancy measurement. It keeps both sets of measurements when nested regions cover the same controls and requests review at the more specific region.

`ui_attach_capture` saves a capture in a revisioned Prototype with its observed render conditions. To compare it later, pass `baseline: {id, revision, assetHash}` to `ui_compare`. A cross-renderer pair requires the reference screen and matching implementation scenario. Comparison requires matching theme, viewport, rendering runtime, device scale and image dimensions. Legacy reference images without structured conditions can still be viewed. The strict comparison returns `incomparable` when conditions cannot be established. Use `region` for an explicit rectangle in image pixels, `masks` for rectangles with reasons, and `includeDiff` to retrieve overlay pixels. The selected revision and original image stay pinned. Interpret differences using the design context.

The Playwright developer audit uses the shared analyzer for an isolated built web example. Its explicitly selected report exposes quality views and screenshots through the existing read-only developer MCP. The desktop Lab's current external UCS runner provides pixels and node geometry through its separately approved connection. DOM diagnostics and named actions over that connection require a supported observation adapter. An unobserved check reports unknown. Review screenshots through the connected AI only when requested.


### Source design workflow
Executable source captures can accept optional `parameters` (up to 12 bounded string values). They are delivered as `architect.<key>` query parameters to the isolated browser document; a prototype explicitly reads these values to select fixture state. For example, `new URLSearchParams(location.search).get("architect.scenario")`. A prototype that does not consume them is unchanged. No source revision is created by a capture. For named profiles, add a root architect-preview.json file with {"scenarios":[{"id":"empty","label":"Empty","parameters":{"scenario":"empty"}}]}. The viewer exposes a selector only when this catalogue exists; the selected parameters are passed to the existing guest entry URL. Changing the selection does not save a source revision. The prototype explicitly consumes the parameters; existing designs without the catalogue continue unchanged.

`ui_source_preview` accepts a bounded list of `steps`: click, fill, press, assertVisible, assertText. Targets are semantic anchor and optional instance, not arbitrary scripts or selectors. Example: `{"operation":"capture","steps":[{"action":"click","anchor":"project-selector"},{"action":"assertVisible","anchor":"project-menu"}],"element":{"anchor":"project-selector"}}` together with prototype id and exact revision. The element result contains computed CSS, geometry, semantic metadata and ancestors; use resolve_prototype_element for the exact source mapping. Recipes are replayed in the isolated guest, not on the user's display. Capture conditions distinguish different requested recipes and parameters. Assertions and errors remain explicit.

The local presentation toolbar includes revision comparison (two isolated captures at the selected supported viewport and matching fixture parameters), a one-shot visual diagnostics overlay, and an opt-in recorder. Recording is bounded to 24 steps and 60 seconds; it records supported real clicks, navigation keys and non-password text inputs, and copies a replay recipe locally when stopped. Unsupported gestures are counted; this is not a general macro or automatic sharing system. In the Information panel, the user may copy a live capture ID for a chosen enabled Local or Remote Lab grant. Only the displayed executable guest is captured; other grants cannot retrieve it. The capture is grant-local, temporary and explicitly marked live. No desktop capture, continuous monitoring or external service. Static text-overlap warnings use line geometry, not glyph-level certainty.

The local visual overlay is a snapshot of ordinary DOM diagnostics. The existing MCP quality report remains the detailed source of project rule results. Revisions and stored source remain unchanged. The AI authors named profiles by editing the optional source catalogue and fixture adapter. Arbitrary complex gestures and exact live application-state restoration remain outside this increment.

### Text overlap coverage and connected runtime

Use `ui_list.diagnosticRuntime` to identify the loaded DOM analyzer: its fingerprint hashes the actual analyzer function, and its rule list includes supported diagnostic identifiers. This is not a build number or proof that a particular page is clean. For the `text-overlap` diagnostic, inspect `coverage.textLineBoxes` and `coverage.textOverlapTruncated`. Missing coverage is unknown, not a pass. A scoped project guideline may use `{"kind":"diagnostics","diagnostic":"text-overlap"}`. The installed regression creates colliding static chronology-like text, checks actual MCP diagnostic evidence, fixes the CSS and reruns the same capture. It also checks the packaged analyzer fingerprint against the tested source. The check measures line geometry, not exact glyph coverage; intentional layers require visual review.

## Reproducible source preview

Check `project_overview.lab` and the registered tool signature as described in [Plugin setup](PLUGIN.md#rediscover-the-lab-contract). Build `ui_source_preview` with the exact source id, revision and operation `status`. Its optional `scenarios` page lists named presets, defaults, catalogue hash and nextOffset. Use `discover: {offset, limit}` to page the catalogue during status or the rendered anchors during inspection. Read the indicated file for full dimensions and constraints.

A versioned source catalogue can restrict values independently of the presets.

```json
{
  "version": 1,
  "dimensions": {
    "screen": {"default":"overview","values":["overview","work"]},
    "data": {"default":"normal","values":["normal","dense"]}
  },
  "combinations": [{"screen":["overview"],"data":["normal"]},{"screen":["work"]}],
  "scenarios": [{"id":"tasks","label":"Work","description":"Dense work queue","parameters":{"screen":"work","data":"dense"}}]
}
```

Resolve defaults, then the named `scenario`, then explicit `parameters`. Each combination is an allowed set. Omitted axes are unrestricted within their declared values. Without dimensions legacy free-form parameters remain available. The isolated fixture reads `architect.<key>` from the URL. It owns routing, synthetic records, clock and random seeds. Set `data-architect-ready="false"` on the document root while initializing and remove it when ready. A profile selection changes no source. The viewer remembers the last selection per project and prototype.

Start with a discovery page and target a unique returned anchor, adding its instance for repeated rows. Each call creates a fresh isolated guest. Replay the same prefix before inspecting a later state. For example, on a design that actually exposes these anchors, pass the following fields with the id and revision.

```json
{
  "operation": "inspect",
  "scenario": "tasks",
  "steps": [
    {"action":"click","anchor":"menu"},
    {"action":"waitFor","anchor":"search","condition":"enabled","timeoutMs":1500},
    {"action":"fill","anchor":"search","text":"Filter"},
    {"action":"assertVisible","anchor":"result","instance":"a"}
  ],
  "checkpoints": [1],
  "element": {"anchor":"search"},
  "discover": {"offset":0,"limit":8}
}
```

Other actions are hover, doubleClick, scroll (optional signed deltaY up to 4000), press and assertText. Use listed keys only. Conditions include visible, hidden, focused, enabled, expanded, selected and text. Waits are 50–5000 ms, within a 45-second preview limit. Select at most three one-based checkpoints and 24 steps. A failed step ends replay with an observed state and terminal capture. Inspect the receipt before interpreting any screenshot. Use ui_cancel to tear down a running guest.

The element receipt includes viewport and document geometry, state, computed styles, token values, the capture ID and a revision-bound source reference. Check the returned byte range and hash with read_prototype_source. An ancestor source is explicitly labelled. Computed values alone cannot identify the winning declaration or React props. F1 still works in the presentation. No remote action targets that surface.

Only settled terminal captures support comparisons. The runtime samples layout, waits for fonts, decoded images and short animations, freezes residual animation, recalculates scrollbar geometry after translated entrance effects and checks two PNGs. A temporary change to scrollbar layout is confined to the terminal offscreen capture. The runtime restores the scroll position or reports instability. The interactive viewer keeps its motion. Use `animated:true` for motion study. Checkpoint images also retain motion. Inspect `conditions` for the source root, resolved fixture, recipe and renderer identity. A changed fixture, recipe, screen, renderer or device scale, or a failed recipe, precludes a comparable result. Reference images retain the comparison key. Use named masks with a reason only for known dynamic regions.

For a design imported with Interface Acquisition, [review a pinned reconciliation plan](LAB-SOURCE-ACQUISITION.md#refresh-and-refactor) and compare the candidate to its exact original before refreshing. When exporting the selected changes, supply accepted captures from the resulting design revision.

## Reviewing quality evidence

Use `ui_inspect` with `view:"summary"` for coverage, rule revisions and the rule snapshot. Built-in findings are counted separately from authored Guideline rules. An authored rule can be outside scope, skipped with a reason, measured or unknown. Zero active rules or zero findings never establish visual quality. Keyboard reachability outside sequential navigation requires manual review of any alternative keyboard path. Contrast on an unsupported background remains unknown. Positioned menus, listboxes and popovers may cover the background. Collisions within one layer still count. Intentional ellipses should expose the full label and scroll regions should be keyboard reachable.

Page `view:"findings"` and expand a group by key for measured versus expected values, geometry, source references where available and screenshot IDs. On that capture call `ui_screenshot` with the group key for a highlighted copy with its own hash. The baseline image remains untouched.

For a bounded audit call `ui_run_tests` with `profile:"source"`, a default theme and viewport and `cases` containing one to eight ordinary capture requests. Each case takes an exact id and revision and may vary the profile, recipe, theme or viewport. Cases share one rule snapshot. Poll `ui_list.job`, inspect its id for deduplicated groups and use the case capture ids for screenshots. Cancel through ui_cancel. Images remain grant-local in bounded history. Retrieve or pin the chosen baseline before it expires.

## Coordinated source library updates and revision retention

Source components still use exact revision pins. In Lab → Design library, select a published executable component, open **Information**, and choose **Update dependent designs** to update all active direct and transitive consumers in the current project in one transaction. **Automatic updates: On/Off** opts the component into propagation on subsequent source saves. Toggling the setting alone does not propagate; the explicit update action applies the current revision. An unchanged synchronization-only request does not create another library revision.

MCP: on an existing component, call `edit_prototype_source` with its exact `id`, `revision`, fresh `requestId` and `syncConsumers: true`, optionally with the source edits in the same request. The receipt includes `updatedConsumerCount` and affected IDs, revisions and root hashes. Persist `manifest.component.autoUpdateConsumers: true` to opt in on subsequent saves; `syncConsumers: false` overrides that policy for an individual save. Read the actual tool schema before use. Imported directories are compared against the prior pinned tree; a locally modified file, package version conflict, cyclic dependency or invalid pin cancels the entire operation. Archived designs are not updated. The operation supports at most 64 active consumers per batch and does not change repository files or bypass Lab rendering approval. Verify each affected design with its own scenarios after synchronization.

Executable source history keeps the latest **20 source snapshots**, the first source baseline, and older snapshots referenced by stored library pins, source reconciliation/provenance, studies, saved capture conditions or pinned content-block references. Protected revisions may exceed the ordinary limit. Unreferenced old roots and their unused content-addressed blobs are reclaimed on source saves and during Janitor maintenance (startup, periodic or Clean now). Historical imported pins remain valid; a later maintenance pass can reclaim a revision when its final stored owner is removed. SQLite reuses freed pages; physical database size need not decrease immediately. Ordinary Knowledge, Document and other architecture history is not pruned. External references pasted outside the structured saved records are not automatically tracked; preserve important checkpoints with a saved Study or pinned reference.

## Automatic gallery thumbnails

Visible executable source designs receive locally rendered thumbnails from their exact current source revision and current theme. Rendering runs serially in a separate offline, sandboxed session using the saved-source runtime. Derived PNGs are kept in the configured cache (bounded, with Janitor expiry), not added to the design's evidence or revision history. The cache is keyed by project, design and theme and checked against the exact source root and renderer build. A changed root, including inherited shell changes, triggers a new render. A failed render retains the last valid image when available and indicates that it is stale. Legacy declarative designs keep their visual composition or latest attached reference. No external project runner is launched for a thumbnail.
