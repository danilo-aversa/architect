# UI/UX Design System and Prototype Studio

Status: native catalogue/studio implemented in incremental MAIN commits, 2026-12-09; see verification and limits below.
Decision (2026-12-09): UI/UX is an independent top-level workspace in the main sidebar. Reuse the authored Architecture graph as its backing store, not a second encyclopedia, separate application or new execution authority. Reuse the recovered Workbench UI library as Architect's first concrete catalogue; the design model must also support other frameworks and projects.

## 1. User workflow and scope

The user or AI studies a UI problem, discovers the existing reusable patterns and why/when to use them, compares alternatives, saves a prototype and its observations, records a chosen design, and relates it to the real implementation. A developer implements outside Architect, then attaches source evidence. Future designers retrieve the applicable pattern and reference revision instead of reinventing it. Studies, alternatives, rejected approaches and superseded revisions remain recoverable.

Architect manages project knowledge, design metadata, asset references and previews. It must not compile, install dependencies, execute arbitrary React/HTML/JS, modify the target repository or authorize development. Existing external prototyping tools remain usable; a declarative interactive preview may only interpret an allowlisted, bounded local schema, not user scripts. No mandatory external service or AI, no separate approval gate.

## 2. A single authored graph

A Design system is a project-scoped root entity; Architecture's stable UUID, revision, lifecycle, links, project ID, history and archive/restore remain the source of truth. Add a discriminated UI/UX model to the existing entity representation (retain the UI pattern kind and legacy tokens/usage text). UI/UX is a catalogue projection filtered by model type, not a duplicate store. Use an optional framework identifier; React is not required for all projects.

| UI entity subtype | Responsibility |
| --- | --- |
| Design system | Library identity, scope, theme strategy, naming, release/source mapping |
| Foundation token | Semantic color, typography, spacing, radius, elevation, motion, density, breakpoint; type, unit, value by theme, alias/reference |
| Primitive | Small reusable UI element: button, input, icon, checkbox |
| Component | Semantic component with variants, slots, props/events, states, accessibility and usage contract |
| Pattern | Recurring interaction/behavior spanning components: master/detail, navigation, draft guard, destructive confirmation |
| Layout | Page skeleton, responsive rules, slots and regions |
| Screen/flow | User goal, route/screen state, action sequence, data and error/empty/loading states |
| Study | Question, context, requirements, candidate designs, observations and recommendation |
| Prototype | Versioned representation of an experiment, reference or chosen design; media, viewport, state, provenance |
| Guideline | Concrete UX rule with context and exceptions (separate from project standing rules) |

Keep only one canonical entity for each logical concept in a project. A pattern may use many components; a component may occur in multiple patterns or screens. Source files remain authoritative for executable implementation, not catalogue metadata. A design token definition must reference its canonical implementation when one exists, not blindly duplicate CSS values. Distinguish authored expected values from observed values; source drift is a warning, not an automatic overwrite or development block.

Use existing relations for contains, uses, depends-on, implements, evidence, documents and justified-by where applicable. Add typed directed UI relations only when needed: applies-to (rule/pattern -> scenario), alternative-to (candidate -> candidate), derived-from (prototype -> design), illustrates (prototype -> pattern or flow), supersedes (new -> old), conforms-to (screen/component -> design/pattern; declaration, not automatic certification). Every edge has stable identity, rationale, project scope, revision/history. For relationships that bind a design decision to a particular historical revision, keep an explicit revision reference; current logical links follow the entity while preserved historical comparisons do not. Allow acyclic containment, reject cross-project relationships unless a deliberate versioned import is performed. Avoid reproducing requirements or decisions; link existing Knowledge records and document sections.

## 3. Metadata and usage contract

Common fields: stable entity ID, canonical key (unique within design system, e.g. component.button), name, subtype, summary, revision, lifecycle, authorship/provenance (Declared / Observed / Inferred), framework and library version where relevant, tags/search terms, scope and related entities. Store source anchors (repo/relative file, export/symbol, revision/fingerprint) using Architecture's existing evidence mechanisms.

A component or pattern has:
- intent: what user problem it solves, semantics, outcome;
- inputs/props, outputs/events, slots, supported variants, dependencies;
- explicit states: default, hover, focus, active, selected, disabled, busy, error, empty; optional states only when relevant;
- use cases: structured scenario rows with stable IDs, human-readable rationale and context facets (surface, user task, selection cardinality, interaction modality, viewport/density, state, role where relevant, reversibility/risk);
- usage directive per scenario: preferred, allowed, avoid, or not applicable; never a developer authorization decision;
- prerequisites, exceptions and replacement/alternative links;
- keyboard/focus order, accessible name/role/announcements, reduced motion, contrast and minimum target requirements;
- responsive behavior, alignment and semantic token links; no arbitrary pixel overrides in every consumer;
- implementation references, compatible versions, known limitations and provenance;
- reference prototypes and evidence: source revision, viewport, theme, state, dated observations; not a claim of runtime quality simply because a screenshot exists.

A scenario matches selected facets only; unspecified facets mean any, not an invented requirement. Structured facets support exact filters; searchable prose supplies rationale and edge cases. Initial retrieval: lexical ranking with exact canonical key first, then matching scenario facets, tags and descriptions. Contradictions or equal alternatives are surfaced as such, with rationale. No recommendation when data is insufficient; show relevant candidates and missing facts. Do not silently treat an archived or superseded pattern as current.

Example:
- Component: WorkspacePage. Use for persistent top-level workspaces. Avoid for short contextual decisions; use ModalWindow. Header owns one page title, with optional contextual view selector; no page-close action. Main navigation is permanent. A page may register a dirty/busy departure guard.
- Component: Button. Use for discrete actions. Primary for the dominant action, secondary for other actions, icon-only for familiar compact commands with an accessible label. Avoid replacing a navigation or collection row with a generic action button.
- Pattern: Compact navigation. Use for frequent top-level route access when space is constrained; retain explicit expansion and current-state indicator. Own independent spacing token; never assume generic action padding controls this role.
- Layout: Knowledge workspace. Use for a persistent collection with selectable items and detail editor. Contains collection rail, shared toolbar, detail scroll surface and optional history. Documents and records are two views within the same destination.
These examples describe the current intended design; exact evidence/variants must be captured from the actual source and verified during seeding.

## 4. Study and prototyping workflow

Study editor: objective, actual UX issue, affected screen/flow, constraints, linked requirements, assumptions, alternatives A/B/C (stable entities), evaluation criteria, observations, chosen option/decision or unresolved result. Keep rejected designs and why. Selection is a documentary choice, not a required approval. A prototype can exist without a Study for fast experiments.

Prototype kinds:
- image/reference: PNG/JPEG/WebP and optional safe reference links;
- annotated screen/flow: regions, hotspots, notes and transitions linked to components and patterns;
- declarative composition: allowlisted component keys, variant/slot parameters, mock data, theme and viewport; no evaluation or scripts; components resolve against a trusted built-in renderer only;
- external executable prototype: exact repository revision and path, or explicit external URL; opened only with user action in a suitable external environment. Architect never executes or auto-loads it in its trusted renderer.

Prototype revisions preserve asset hashes, referenced component revisions, state, viewport, theme, date, source/author, observations and relation to the study. Comparison supports two selected revisions/alternatives at identical viewport and state, light/dark, narrow/wide; compare visual differences and evaluation criteria. A mockup is not implementation evidence. Observations may be manual or imported from external diagnostic reports; do not generate fake test results. Promote a prototype to a reference by associating it with a chosen pattern/flow revision; preserve history rather than copying the whole record. A real implementation can point to the reference plus exact source evidence and observed diagnostics.

## 5. Storage and safety

Rust owns validation, persistence, search, revisions and scoped links. UI consumes existing core IPC. Extend the model in a backward-compatible fashion: legacy UI pattern tokens/usage remain intact; migrated records receive a subtype and retain their original text and history. Add normalized indexes for catalogue facets only as needed; derive/rebuild indexes from authored records. Keep small metadata in revisioned entities; never embed images or large prototype payloads in the existing 16 KiB model JSON. Store imported media as managed content-addressed blobs with MIME, length, SHA-256, dimensions and explicit project ownership/reference, outside installation/AppData and under the configured workspace data or explicitly configured managed asset location. No unmanaged absolute source path in exports. Validate actual format and size, reject unsafe formats/active content, symlinks/path escape, remote automatic loads and data beyond limits. Preserve historical blob references on archive, restore, revision and export; garbage collection only after explicit safe reference accounting. Backup/restore must include managed assets and manifest checksums atomically/consistently with record references before advertising portable prototype support. Project export has explicit include-assets option and never includes credentials or private source bytes by default.

Initial studio is local and offline. Cross-project reuse: explicit export/import of a chosen catalogue revision, with origin ID/revision and mappings to locally assigned stable IDs; no implicit global project access. Avoid duplicating dependencies on repeated identical imports; conflicts are visible, never overwrite local edits automatically. Shared asset deduplication may be physical only, with project-scoped access.

## 6. Architecture UI

Provide two independent main-sidebar destinations: Architecture for structural models and UI/UX for design. UI/UX presents a collection rail with subtype filters (Foundations, Components, Patterns, Layouts, Screens/Flows, Studies, Prototypes, Guidelines), a single search with contextual facets, and a detail editor/inspector following the existing Knowledge composition. A component detail exposes Overview, Usage, Contract/States, References, Relations/History as progressive views only where useful. Show the most actionable usage guidance first. Study detail supports alternatives and prototype comparison. Prototype viewer preserves safe preview state, original aspect ratio and optional annotation toggle; previews are not executable project code. Use shared primitives and the existing architectural backlinks, deep links, archive/restore and one project-scoped search. Use the existing shared editor and model; keep separate navigation and cross-domain links. Do not duplicate storage or ship placeholder pages.

## 7. AI and plugins

Use the same canonical catalogue for UI and AI (not a static duplicate inside plugin skill files). The local/remote plugins share a guidance skill: before UI design, locate the relevant screen and existing patterns by canonical key or context; retrieve the selected usage contract and referenced variants, dependencies and tokens; prefer a suitable current pattern; if a gap exists, document a proposal/study or new reusable pattern instead of inventing one-off styling. If catalogue unavailable, use available source and state the limitation; no blocking authority.
- Extend scoped architecture search with subtype/facet filters and bounded summary results, then fetch exact entity/revision and usage scenarios on demand. No large automatic whole-library dump.
- Expose prototype metadata and links only within the Architecture grant; actual media/content requires explicit access and size limits. No remote asset URL leaks or private data by default.
- Use existing stable record/reference conventions. When UI authoring via MCP is implemented, explicit write scope + expected revision + validated types; never bypass current read-only architecture grants. Local and remote follow identical semantics. Skills guide design, not authorize coding.
- Suggested response structure for design: UX goal / relevant existing components + IDs / applicability + exceptions / proposal or alternatives / reference prototype / missing evidence. Delivery: changed implementation references + catalogue revisions + actual verification status.

## 8. Functional implementation slices

A — Catalogue and usage contracts: extend typed UI pattern model with legacy compatibility; add independent UI/UX workspace, search/filter, structured scenarios, relations and history; seed a small real library catalogue from Workbench-derived public API (Button, Icon, NavButton, CollectionHeader, WorkspacePage, RecordToolbar, WorkspaceEmpty, AccordionSection, ModalWindow, semantic tokens). Test create/edit/search/archive, project isolation, existing graph preservation and actual applicable/avoid retrieval. No hard gate.
B — Study/compare: study and alternative records, link decisions and requirements, versioned static prototype references, compare alternatives by explicit criteria. Managed asset import and backup/restore as one usable vertical increment if assets are included.
C — Declarative prototype composer: bounded allowlisted compositions, component variants, mock states, responsive/theme preview, annotations and interaction transitions. External prototype links for arbitrary React/HTML code. No code execution inside Architect.
D — Source evidence and drift: revision-bound symbol/source links, observed vs declared values, link screens and usage; import external UX diagnostics and preserve reference screenshot revisions. Display mismatch warnings, no automated source edits.
E — AI navigation and reusable export/import: scoped filters, usage retrieval, local/remote skill, versioned project-to-project library transfers with dependency mapping and safe asset sharing. Deliver each functional slice to MAIN after normal focused verification; no speculative infrastructure, duplicate store or mandatory sequential approval.

## 9. Acceptance examples

1. Search for "persistent collection editor"; find the Knowledge layout, its usage constraints, reference screen and constituent components; opening it navigates through real graph edges.
2. Open Button; distinguish normal action, compact navigation, collection row and icon-only scenarios. Retrieve the applicable variant, token and evidence, not merely a generic component name.
3. Save two alternatives for a page, compare them, record a decision, then reopen the rejected alternative and exact referenced revision months later.
4. Archive a superseded prototype; existing decisions and historical links remain resolvable. Restore preserves IDs and revisions.
5. Export/restore the project and any included assets without relying on temporary paths or external services; checksum failures are explicit.
6. AI retrieves a bounded, relevant usage contract under the selected project grant, never another project's private prototype. AI can continue external development if Architect is offline.
7. Actual source change does not rewrite the authored specification. A stale evidence link is marked stale; user can update the catalogue deliberately.


## Implementation status and limits

The existing graph stores all ten UI subtypes and revisioned metadata/scenarios. The top-level UI/UX workspace supports filtering, editing, import of the canonical library, safe interactive previews with multi-screen transitions, theme/width controls, reference images/annotations, and study comparison pinned to saved revisions. Raster bytes (PNG/JPEG/WebP, 2 MiB each, at most 4096 pixels per side, 16 MP; no animated WebP) are content-addressed in project-scoped SQLite schema 14; metadata refers to hashes, backups preserve historical assets, project export offers explicit inclusion. Catalogue snapshots transfer across projects with optional images, remapped IDs, exact structured history, and non-overwriting origin checks; current internal links are copied, not raw source bytes or historic edge states. The bounded composer supports heading, text, button, input, checkbox and accordion nodes; actual arbitrary React code is linked as an external reference, not executed. The source fingerprint inspection and relationship graph are reused. MCP architecture search accepts context facets and exact historical reads. An independent opt-in write grant enables creating, updating, archiving and restoring entities and relationships, including structured UI/UX records. The prototype renderer is a simulation, not a real browser viewport emulator or evidence of source implementation. Native image previews are decoded by the renderer; invalid images report a display error. Full arbitrary framework/component rendering, automatic screenshot diffs, full project JSON restore, are intentionally outside this increment. Live ChatGPT client installation and visual review on a user machine remain separate checks.


The seed covers 98 public renderer components (114 total catalogue entries), with context-specific scenarios, source paths, retired legacy disclosure entries and declared composition relationships. Contract fields and foundation-token metadata are individually editable; the source reference may be linked to an indexed file fingerprint. Release builds install the exact NSIS distribution to an isolated Windows runner directory and launch the installed application for the full smoke suite.


## External implementation review

The [UI/UX Lab](UI-UX-LAB.md) bridges real renderer captures and this catalogue without adding execution to Architect. The existing external browser and desktop audit produce fingerprinted per-capture manifests. The Prototype editor can import a selected capture and append observed diagnostics while retaining authored design and revision history. Use the existing Study comparisons and evidence links. The standalone Lab MCP can retrieve actual image content and, with explicit operator opt-in, run predefined fixture scenarios. Client connection and live desktop control are separate capabilities; neither is implied by installing Architect.


The native Electron Lab is also exposed through the existing Architect connection under its explicit synthetic-data-only grant. It produces actual installed-renderer PNGs and diagnostics; ui_attach_capture uses the independent architecture write grant and exact Prototype revision to retain selected evidence in the existing managed asset store. No arbitrary project execution or desktop capture is introduced.

## Prototype Studio (spatial design)

Open UI/UX, choose or create a Prototype record, set its canonical key, then choose **Open Prototype Studio**. Screen frames are explicit and revisioned, with desktop/tablet/mobile presets and custom dimensions; elements are freely positioned, resized, grouped, aligned, reordered, and styled. Ctrl/Shift selects multiple elements. Drag and resize work directly on the canvas; inspector fields allow exact coordinates. Insert supported controls and structural mockups; catalogue insertions record the canonical component key and revision as a declared reference, not a live implementation binding. Use Preview full screen for interactive navigation and the monitor icon for native fullscreen. Esc exits presentation. Closing the studio retains the draft; Save entity persists the entire prototype. Opening the studio converts a legacy linear prototype to a spatial draft; the prior saved revision remains intact. No product-level screen or element quota and no prototype model byte quota. Positive integer geometry (limited by the rendering engine), validated hex colors and no executable project code. Simulated navigation targets named screens; rendering does not execute the actual application.

AI access uses existing revisioned architecture create/update/read tools. Spatial models contain `frames: [{name,width,height,background}]`, existing `nodes` extended with `rect: {x,y,width,height}`, optional `appearance: {background,color,fontSize,radius}`, `group`, `componentKey`, `componentRevision`. Explicitly shared prototypes can be rendered with `ui_capture_prototype` (exact entity ID/revision, screen, theme and viewport), then viewed via `ui_screenshot` and compared via `ui_compare`. Captures are simulated design evidence, not implementation verification. No extra tunnel or plugin registration.

Incremental MCP access: `read_prototype` pages frames or a single screen's nodes; `edit_prototype` atomically applies frame/node operations at an exact revision. The network message budget limits each batch, not the saved project. The local editor saves a complete revision; very large projects remain memory/storage dependent.

### Native instances and observed reconstructions

Catalogue-bound, non-observed Studio nodes render the compiled shared control and its current design tokens without node-specific visual overrides. Node bounds place and clip the control; they do not restyle its intrinsic typography, radius, or padding. Button variants, size, icon and presentation are semantic properties; text role is semantic. Observed `visual` nodes keep their original reconstruction styling, explicitly distinct from native instances. Catalogue entries without a supported instance adapter remain visible but disabled in the insertion rail. A saved catalogue revision is a design reference, not an archived executable version of the compiled control. Historical prototype documents are not rewritten. Unsupported complex adapters and exact historical runtime resolution remain separate work.

The shared `NativeInstances.tsx` registry owns native authoring support and the trusted instance renderer. Catalogue examples reuse this renderer for supported primitives and representative composites; richer context-dependent specimen demos remain explicitly separate. Unsupported entries stay visible and disabled in Studio. The browser audit compares the same Button variant, icon, content, theme and intrinsic layout in catalogue and Studio, including computed typography, padding, background, border, radius, shadow and dimensions. No comparison across different viewport transforms is treated as component parity.

The Studio library insertion audit enumerates all built-in catalogue entries, inserts and renders every supported native adapter through the actual editor, and verifies that the remainder is explicitly disabled. Contextual grid sub-elements, asset-backed comparison tools, command palette (global shortcut), and recursive Studio tooling are intentionally not free-standing design instances. Their catalogue specimens remain available for study; adding real slot/context support is distinct from rendering a substitute.

The insertion rail opens in Library mode. Free concept shapes are a separate explicit mode. Native/observed/concept origin is visible in the editor. Core drops legacy appearance overrides when saving a new native revision, while keeping existing historical records intact; observed and unbound nodes retain their appearance.

### Composed layouts

Prototype frames may have a row, column or responsive grid layout. Native container nodes accept child references through `parentId` and an explicit `slot`, with token-based `layout` (direction, gap/padding 0–5, alignment, columns 1–6) and `widthMode` / `heightMode` (fixed, fill, hug). Unparented legacy nodes with no frame layout retain their absolute coordinates. The editor supports parent selection, slot selection, Auto layout wrapping, hierarchy-preserving duplicate and descendant removal. The real production ArchitectShell is shared with the main application; a shell prototype renders real navigation and page content slots, not a reconstruction. Native interactions in the prototype are simulations. The full-screen player distinguishes Fit (uniform scaling), 100% and Adaptive (actual viewport, auto-layout frames only). Historical revisions are preserved.


## External project library in Prototype Studio (UCS v1)

Use an independently launched renderer that owns the project's real component implementations. Architect does not load or execute project code in its trusted renderer. The reference React/Electron adapter is `examples/external-ucs/runner.cjs`; from a development checkout with installed npm dependencies, run:

```powershell
$env:UCS_PROJECT_ID = '<selected Architect project UUID>'
$env:UCS_RUNNER_TOKEN = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$env:UCS_RUNNER_PORT = '0'
npx electron examples/external-ucs/runner.cjs
```

Use the printed `UCS_EXTERNAL_READY` port and the session token in a new UI/UX Prototype → Concept → Use project library. Approve the native connection prompt only for a trusted local runner. The token is not persisted; switching projects revokes the connection. Stop the runner separately after use.

The adapter binds to loopback only. Its authenticated endpoints are GET /v1/library, POST /v1/render, and POST /v1/interact. The manifest declares project identity, a fingerprinted library revision, component keys/revisions, typed properties, slot cardinality and accepted component types, and typed events. The canonical composition is a rooted instance graph, not reconstructed JSX or a screenshot. The runner returns actual PNG pixels and instance geometry; supported events are sent back to that process. The source JSON can be exported to the project's integration code, imported, or three-way merged against a retained baseline. Unknown/mismatched revisions and invalid graphs are rejected; the native disconnected catalogue specimens make no runtime calls.

Save the prototype as a normal revisioned Architecture record. The saved design contains the manifest, compositions, scenarios and baselines, not executable source, tokens or cached screenshots. For an existing library with a different revision, reconnecting is not a silent upgrade: resolve the component contract migration explicitly. The sample demonstrates actual React parity and interaction, not a generic importer for arbitrary legacy JSX or every framework.

Run `node scripts/external-ucs-electron.cjs` after `npm run build` on a Windows development host with installed Electron and Edge to qualify the sample runtime and Studio journey. The browser fixture checks the authoring workflow; Rust Core separately checks real database revision persistence. Installed-app QA remains a distinct requirement.


## Finite UCS completion plan (2026-12-10)
1. Project library: create/import an independent real component library, visually inspect actual specimens and variants, create reusable components, persist a single project library and use it in two independent studies without reimporting. Preserve exact library revisions.
2. Authoring and refactoring: build one new screen and acquire/edit one existing screen from an external project, export the composition, run it in the target application and reimport. A project adapter owns actual components and source acquisition. Support a second implementation technology without requiring generic JSX inversion.
3. AI workflow and release: query the selected project library, create/update components and studies through MCP, open and edit the result in Architect, then publish the integrated Windows installer and run the actual workflow. Full migration of Architect's own routes is not required to close UCS; Study 01 is useful regression evidence, not the general engine's critical path. No unrelated refactoring or certification work. Each cycle closes only on its visible result.


### Cycle 1 — Project library workflow

Create a Prototype in UI/UX, choose Concept → Use project library. For a project with an existing library, connect its approved renderer or import the manifest. For an empty web project, choose Create web starter library: this creates a project-scoped HTML/CSS/JavaScript starter, not a copy of Architect's own components. Register project library stores one canonical Design system record (`library.external`) with revision history. Later studies can use the saved library without connecting or importing again. Rendering an external library still requires its runner; the included web starter needs no separately installed runner. The Design system record opens real graphical specimens with editable preview properties and variants.

Select a complete component or subtree in Studio, enter a name, and Save selection as reusable component. Other studies of the same library revision can insert that definition from Reusable components. The definition is independently revisioned in Architecture. Each insertion expands its exact composition into the real project primitive graph with fresh instance IDs; editing one instance does not mutate the definition or silently rewrite earlier studies. New primitive implementations remain the responsibility of the project's adapter/source code. In web starter studies, Export web page saves an executable standalone HTML file using the exact same component implementation as the preview. No project source file is overwritten implicitly. Existing pre-registry studies retain their historical library snapshots; new designs must use a registered revision.


### Cycle 2 — Acquire, edit and apply a project screen

The optional authenticated runner endpoints GET /v1/screens, POST /v1/screen and POST /v1/screen/apply expose the adapter's own production screen source. The adapter determines the canonical source store; Architect sends a logical screen key, not a filesystem path. The reference React project uses `examples/external-ucs/screens.json` in production and preview. Set `UCS_PROJECT_SCREENS` to an explicitly chosen copy to experiment safely. Launch an actual source-defined screen using `UCS_PRODUCTION_SCREEN=dashboard` and `UCS_PRODUCTION_OUTPUT` to capture its rendered output in the reference runner.

In Studio choose an existing screen and Acquire project screen. Edit it, then Apply linked screen (requires explicit desktop consent). A changed source revision rejects the write; Refresh linked source merges independent edits or reports conflicts without overwriting them. Create project screen applies a new route key from a new composition. Both operations preserve the returned source revision and baseline in the study. Export composition file saves canonical JSON and Acquire composition file reads a user-selected JSON or web-starter HTML file without executing it. Web-starter export includes its canonical source and supports re-acquisition; manually changed HTML is rejected rather than approximated. An external framework needs its own trusted adapter and source integration; arbitrary JSX, CSS or HTML is not inferred or rewritten. Existing application logic remains the responsibility of the project's adapter/controller.


### Cycle 3 — AI authoring through existing MCP

Search the project UI library using search_architecture (domain ui, query library.external). read_prototype(section library) pages actual registered component contracts on the library record or external prototype; externalScreens and externalNodes page a study without transferring its complete manifest. Create an empty Prototype using create_architecture_entity, then edit_prototype with useProjectLibrary (libraryEntityId and exact libraryEntityRevision), addExternalScreen, putExternalNode and setExternalRoot in one atomic batch. Subsequent property, slot, scenario, node and screen edits use the exact current revision. A single-screen prototype with key component.external-composed.<UUID> can be authored the same way and reused in Studio. The existing Architecture read/write grants and selected-project scope apply; no separate tunnel/configuration. Source baselines remain unchanged and design writes do not execute or publish source code. The actual graphical record opens in Prototype Studio with the matching approved project renderer.
