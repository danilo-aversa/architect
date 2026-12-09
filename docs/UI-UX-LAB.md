# UI/UX Lab — implementation evidence

The Lab runs outside the Architect application and its knowledge-only MCP. It uses the existing Playwright fixture audit, and can read completed desktop audit reports. It does not inspect a user's open application or personal database. No arbitrary commands, selectors, URLs or project files are accepted over the Lab MCP.

## Capture and review

From the repository root with dependencies installed and renderer built:

- npm run test:ux:quick -- --scenario=ui-ux --theme=dark --viewport=1320x850
- npm run test:ux:quick
- npm run test:ux:deep

The existing report output contains PNGs, a report.json, and a per-state .evidence.json manifest with source, commit (or local), timestamp, theme, viewport, bounded diagnostic observations and SHA-256 of the PNG. Keep each manifest beside its PNG. A finding is an observation, not a design decision or approval.

In Architect, open Architecture → UI/UX, choose or create a Prototype, then use **Import implementation capture** and choose its .evidence.json. The passive importer checks the sibling PNG, fingerprint and size; the asset is stored via the existing managed image mechanism. Observations are appended without replacing authored decisions. Save the prototype to retain the evidence with the normal revision history; link it to the relevant Study or component via existing relationships. If the observations limit is reached, create a separate prototype. The UI currently imports one capture at a time, with an explicit local file picker.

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
