# UI/UX Lab — implementation evidence

## Visual-first desktop catalogue

Selecting a registered Architect component renders its compiled shared React component with interactive local examples and the selected theme. Details are optional; the Concept view is an editable declarative simulation, not an implementation screenshot. Existing prototype data and historical evidence are retained. In Concept Studio the Native controls catalogue inserts explicitly supported shared controls (including real select, text area, switches and buttons) rather than inferring a generic placeholder from a component name. Other components remain inspectable as native specimens; legacy concept nodes without a binding are labelled as concept fallbacks. Pinned catalogue revisions are not a claim that the current executable contains a historical component implementation. The known full-application and individual screen prototype keys select actual current renderer screens, while unlinked prototypes remain explicitly conceptual. Current renderer screenshots carry the installed version, theme, dimensions and synthetic fixture provenance. Open live reference starts a separate sandboxed window with the same renderer and synthetic records; it has no production IPC, database, network or remote grant access. It permits navigating the fixture, not editing the real application or running project code. Full screen reference shows the actual captured image. The local visual reference does not require the MCP grant.

## Native Architect connection

The packaged desktop application includes an isolated native Electron visual Lab. It uses the actual installed renderer with deterministic synthetic fixture data, a separate sandboxed preload and non-persistent Chromium session. The Lab cannot read the user's live desktop, project data, repository, credentials or arbitrary URLs; it does not execute imported application code. The same fixture and DOM diagnostics engine are reused by the external Playwright harness.

Open **AI context → Local connection** or **Remote connection** and select **Enable UI/UX Lab (synthetic data only)** when enabling the existing grant. The existing MCP executable, configuration path and remote tunnel/app identity remain unchanged. After installing an updated desktop build, re-enable the grant and reconnect/refresh the existing client tool catalogue so it discovers the new methods. No second MCP registration is required. Conversation-specific worker grants do not currently expose the native Lab. Captures are scoped to a grant and cleared on revocation. They can be saved to the project catalogue only with independent Architecture write sharing.

| Tool | Purpose |
| --- | --- |
| ui_list | Discover available scenarios, themes, viewport sizes, capture IDs and current audit progress |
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

In Architect, open UI/UX, choose or create a Prototype, then open **Details**, use **Import implementation capture** and choose its .evidence.json. The passive importer checks the sibling PNG, fingerprint and size; the asset is stored via the existing managed image mechanism. Observations are appended without replacing authored decisions. Save the prototype to retain the evidence with the normal revision history; link it to the relevant Study or component via existing relationships. If the observations limit is reached, create a separate prototype. The UI currently imports one capture at a time, with an explicit local file picker.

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

With both the existing UI/UX Lab and Architecture read sharing enabled, `ui_capture_prototype({id,revision,screen,theme,viewport})` renders only the selected declarative screen at an exact saved revision in the isolated Electron player. The resulting capture is tagged as a simulation (`electron-declarative-prototype`), not an application fixture or implementation screenshot. Use `ui_screenshot`, `ui_inspect` and `ui_compare` as before; compare identical prototype IDs/screens/themes/viewports. No live desktop capture or project source execution. Archived prototypes must be restored first.

Large prototype authoring uses `read_prototype` and `edit_prototype` on the existing Architecture grant; page reads and apply incremental batches at the returned revision. No screen or element quota is enforced.


### Bundled Architect screen library

In UI/UX, open Catalogue transfer and select Import Architect screen library. The import creates editable screen reconstructions and galleries of shared components for both themes. Reference images preserve the observed renderer with synthetic data. The bundled build identity distinguishes screen libraries across builds. Reimporting the same build preserves existing records and revisions.

## Project quality rules and evidence

Enable the existing UI/UX Lab and Architecture read sharing. Use Architecture write sharing to create or revise a rule. The Lab snapshots the connected project's active rules when an opted-in capture or sweep starts. An Implemented UI Guideline with a `qualityRule` participates in runs. Planned, retired and archived records remain ordinary catalogue records.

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

`ui_attach_capture` saves a capture in a revisioned Prototype with its observed render conditions. To compare it later, pass `baseline: {id, revision, assetHash}` to `ui_compare`. A cross-renderer pair requires the reference screen and matching implementation scenario. Comparison requires matching theme, viewport, rendering runtime, device scale and image dimensions. Legacy reference images without structured conditions can still be viewed. The strict comparison returns `incomparable` when conditions cannot be established. Use `region` for an explicit rectangle in image pixels, `masks` for rectangles with reasons, and `includeDiff` to retrieve overlay pixels. The selected revision and original image stay pinned. Interpret differences using the design context.

The Playwright developer audit uses the shared analyzer for an isolated built web example. Its explicitly selected report exposes quality views and screenshots through the existing read-only developer MCP. The desktop Lab's current external UCS runner provides pixels and node geometry through its separately approved connection. DOM diagnostics and named actions over that connection require a supported observation adapter. An unobserved check reports unknown. Review screenshots through the connected AI only when requested.
