# Architect UI — Workbench recovery

Source: Workbench main at `75f4c06c2093be5e10ae0cfdab8a5db31af6fbe0`. Recovered the actual React primitives/compositions, interaction/layout/data helpers, Font Awesome catalogue, Foundation CSS and original canvas texture. The Workbench Markdown parser is copied under the library with its import path changed. Execution/consent/review/authority-specific domain compositions are deliberately excluded. No Workbench runtime or data is imported. The UI library is local, independent of MCP and core behavior.

## Consumer contract

Import named presentation components only from `apps/desktop/renderer/ui/index.ts` (relative `./ui/index.js` in feature modules). Use Button/Icon/IconButton/ListRow, GraphNodeCard, StatusBadge, ShellSurface, ModalWindow and the existing shared layout/control components. Use the smallest matching public component. Architect extensions in Structure.tsx provide shared semantic Layout/Text, field groups and labels, native form variants with Workbench wb-input/wb-choice styling (browser date, native select, validation, exact label and event contracts), and an editable table projection. These preserve Architect's existing forms and cell-level revisions while the original Workbench custom Dropdown/TextField/DataTable remain available. No feature CSS. All layout roles live in the central architect-layout.css using Foundation semantic tokens. A standard Button's visual treatment is owned by the shared Button and Foundation; no per-feature override. Use the shared library to add any missing reusable variant; do not make a local replica.

The native OS window chrome, trusted Electron file picker/message boxes and index.html bootstrap are not React renderer surfaces. Feature compositions may supply domain data, state and callbacks, but cannot emit raw DOM or import private UI modules. Structural layouts are registered names; a new reusable layout or component changes the explicit library contract, not a local stylesheet.

## Automated checks

- `npm run lint:ui`: TypeScript AST analysis of all renderer TS/TSX/JS/JSX/MJS/CJS files, with exact library-module and stylesheet allowlists, public export inventory, import boundary, explicit feature compositions, no intrinsic JSX or inline SVG, no unapproved dependency, visual prop overrides, interactive structural markup, raw factories or dynamic imports. No debt baseline, no general exemption for new files.
- `npm run test:ui`: current production source must have zero findings, positive and negative examples. New components and public exports must be registered in ui/contract.json, with actual implementation.
- `npm run smoke:win`: existing packaged functionality plus DOM inspection of shared controls on actual screens, both themes, central Button padding token mutation (restored after test), screenshots of populated representative surfaces. The CI artifact is Architect-UI-snapshots.

Static checks prevent ordinary source-level bypasses, not every possible semantically equivalent program. Runtime probes complement, not replace, visual/accessibility review or real user-machine validation. The tests do not introduce approval, certification or execution governance inside Architect.

## Workspace navigation and read-first views

Overview, Knowledge, Architecture and UI/UX are the four primary destinations in the shared ArchitectShell. Settings opens from the gear at the bottom of the navigation rail. The title bar contains native window controls. The status bar reports connections and app state. Select or create a project from the project menu. Change and persist the palette under Settings → Appearance.

Knowledge Records and Documents share the hierarchical TreeView and document reader. The outline tracks the visible heading and the compact layout exposes the index and outline as keyboard-accessible panels. Registers retain the table workspace. Record, document and register editing starts from an explicit action. Architecture uses the same ArchitectureGraph for read-only exploration and layout editing. Explore keeps collapse and camera state in the view. UI/UX uses Design Gallery and Design Library tabs. Saved designs expose the existing Prototype Studio entry. The gallery observes an already connected external renderer and leaves reconnection to the existing consent path.

Architect uses permanent navigation and one full-height `WorkspacePage` for each functional module. The shared `WorkspaceNavigation` provider routes direct page changes through the same dirty/busy guard as close. Short project/revision dialogs remain dialogs. The existing Workbench primitives remain the only presentation API. Shared semantic tokens provide restrained neutral dark/light surfaces, a blue accent, readable hierarchy and responsive rail/list/detail layouts. Keep common tasks visible; place optional/technical actions behind explicit tabs, icon controls with accessible names, or disclosures. Do not scatter repeated buttons, duplicate captions, nested decorative cards, or oversized centered empty states. `scripts/ui-runtime.mjs` measures eleven actual layout invariants per populated view and captures normal/minimum-size screenshots, both themes, in the integrated packaged smoke. These measurable checks complement human visual review, not replace it; no per-commit installer or aesthetic certification gate.

## UX quality diagnostics

The path-scoped Renderer workflow includes a fast browser audit of the actual Vite bundle. An independent UX Quality workflow runs the multi-state, multi-size fixture matrix and optional real unpacked desktop smoke. See docs/UX-QUALITY.md for rules, limitations, reports and explicit visual reference comparison. Diagnostic findings are not a certification or authorization gate.

## Unified workspace composition
Knowledge is the reference for every collection page. WorkspacePage owns one title row (no page close button), CollectionHeader owns the collection label and icon-only creation action, WorkspaceEmpty owns empty states and Metrics owns labeled numeric/status tiles. All collection rails use the same width, spacing and typography. AccordionSection composes the original Accordion; old Disclosure primitives are prohibited in feature code. Ordinary secondary buttons have a visible filled surface; navigation/list rows remain quiet. The navigation rail defaults to icons and expands explicitly. Overview provides Dashboard, Work items, Chat Coordinator and Chronology, with Context Inspector on the dashboard. Architecture provides entries for Repository and GitHub. The quick audit compares actual empty-project page geometry and text styles against Knowledge, not just individual controls. Retain true modal/drawer close buttons and unsaved guards.

The UI milestone includes a focused actual Electron native window probe using the same controller as the application (fullscreen by default, no menu, F11, minimize/maximize/restore). It runs only in the on-demand UX workflow, without Rust or packaging. The integrated smoke also checks the real default startup before resizing. Quick browser checks compare all eight collection pages against Knowledge and inspect actual secondary button backgrounds and title-bar window command dispatch; snapshots include the previously missed empty Documents and Architecture pages.


Knowledge exposes Records, Documents, and Registers under one heading. Architecture, AI context, and connected repository and GitHub views also use the fixed `BrowserTabs` variant through `WorkspacePage`. The current tab identifies its content panel. Arrow keys move focus and Enter or Space opens the focused view, so moving focus alone leaves the current draft and view in place. The active browser-style silhouette joins the content canvas. Independent dirty guards and storage contracts continue to apply.

Overview and Settings use the workspace variant of the shared `Panel` with common heading, body, actions, and status treatments. Design Gallery uses shared `SelectableCard` tiles with revision-pinned reference images when available. The shared shell applies both palettes and pauses transitions during the theme change to preserve contrast between frames. Reduced motion suppresses the nonessential desktop reveals and press movement.


## Planned design knowledge catalogue

[UI/UX Design System and Prototype Studio](UI-UX-DESIGN-SYSTEM.md) will model this library as revisioned, context-aware Architecture records linked to actual source, usage scenarios, studies and prototype references. The existing public React API and CSS remain implementation truth. No new runtime or mandatory development authority is implied.
