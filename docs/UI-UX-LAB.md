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


### Project renderer in Prototype Studio

Create or open a UI/UX prototype, then select **Use project library** in the concept view. Connect the approved runner for the selected project over loopback. Studio uses the runner's declared component library to compose screens, preview their output and route declared interactions. Copy or import canonical composition JSON for source editing, and use **Merge incoming source** to reconcile it with local edits. Saving stores the composition and its library revision in the project architecture record. Connection credentials stay in the session.

The external renderer test compares rendered pixels with an independent Electron process using the same sample project library. Its Studio journey uses the browser Architecture fixture. The Core test independently saves the external design, reopens the SQLite database, retrieves earlier revisions, and checks rejection from another project.

### Bundled Architect screen library

In UI/UX, open Catalogue transfer and select Import Architect screen library. The import creates editable screen reconstructions and galleries of shared components for both themes. Reference images preserve the observed renderer with synthetic data. The bundled build identity distinguishes screen libraries across builds. Reimporting the same build preserves existing records and revisions.
