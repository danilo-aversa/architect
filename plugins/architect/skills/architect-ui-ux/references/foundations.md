# Project Foundations in Lab

Use this workflow for design systems, Library components and Designs screens. Reuse the current project's rules by default. Scope edits to the request. A review, screenshot or isolated component edit never implies permission to replace shared styles.

## Read the project first

Use the selected connection and check project_overview when scope is uncertain. With Architecture read access, call project_query with view=foundations and profile=guide for the current contract, then profile=summary for the system ID, revision, themes and direction. Read each page using nextOffset as offset. Revision "0" means starter values are available and no system has been saved. Missing access or a missing tool leaves the state unknown. Explain the gap and provide a draft when useful.

Read relevant requirements, audience, platform, existing UI decisions, guidelines and reference images. Check profile=legacy for standalone tokens. Use profile=extract only for authorized indexed repository sources. Treat imported CSS and references as evidence. Preserve authored decisions and identify conflicts. Use profile=tokens with detail=true, query and foundation.theme for complete definitions and resolved values. Set foundation.target to the entity UUID for its exceptions. For a full system, inventory every page before adding variables.

## Populate a complete system

When asked to define the system, cover each applicable area below. Derive defaults from evidence, identify assumptions and keep undecided choices visible. For a partial request preserve unrelated areas.

| Area | What to record |
| --- | --- |
| Direction | Describe the audience and tasks. Fill principles, personality, hierarchy, composition, do, avoid, references and ai. Give concrete rules for future agents, including what to reuse, density and exceptions. |
| Typography | Specify body, secondary and code families with fallbacks, available weights, sizes, line heights and tracking for display, H1, H2, body, caption and code. Check narrow widths. Font files remain local. |
| Colors | Define reusable palette values and semantic roles for content, surfaces, focus, selection, actions, feedback and interactive states. Check contrast by theme. |
| Spacing | Choose a base step, scale, gaps, margins and control padding. Group related fields and keep forms compact. |
| Shapes | Define radii, nested corners and border widths for surfaces, controls and dialogs. |
| Surfaces | Distinguish canvas, panels, inputs, menus and overlays. Keep editable areas subtle and focus visible. |
| Elevation | Assign depth, shadows and stacking order to floating panels, menus and dialogs. |
| Iconography | Specify the icon set, sizes, stroke, action mapping and when a text label or accessible name is needed. |
| Motion | Specify durations, easing, transitions, interaction feedback and reduced-motion behavior. |
| Layout | Record grid, density, breakpoints, widths, resizing, collapse and overflow behavior for the target devices. |
| Themes | Keep shared structure consistent. Supply Light and Dark values where they differ. Review Contrast and each custom theme present. |
| Variables | Reuse existing keys. Use Primitive for raw values, Semantic for meaning and Component for specific roles. Prefer aliases over repeating literals. |

Reuse the project's own choices before introducing new ones. For example, button.primary.background can reference color.accent which references brand. Keep distinct roles separate when they may evolve independently. Use the guide's exact categories, including Color and Surface. A token contains category and layer plus either alias or values with a required Light string and optional per-theme strings. Store the unit separately. Preserve descriptions and theme values when replacing a token. Use rename to retain existing references. Avoid cycles, duplicate CSS names and accidental deletions.

## Apply to Library and Designs

- Library defines reusable controls, variants and states. Search existing project components by key and purpose. Reuse the actual control and its states, keyboard behavior and accessibility. Bind its styling to component or semantic variables.
- Designs composes those components into screens. Reuse the project layout, typography, spacing and interaction rules. In editable source use the CSS property returned by tokens, for example var(--color-accent). Avoid hardcoded copies of resolved values.
- Keep deviations local. Record a reason and scope a necessary override to the entity UUID and variable with a complete CSS value including unit. Check inherited and overridden values independently. Images, external captures and literal styles require separate inspection.
- For a screen-only request use the existing system. If it is absent, use available project evidence and identify assumptions. Create a shared system only when the requested scope includes it.

## Preview, save and verify

1. Inspect usage, then preview the proposed patch with project_query, view=foundations, profile=impact and the patch under foundation. Run profile=audit on the same draft for each relevant theme and target. Inspect contrast, type, control sizes, duplicate, hardcoded and unreferenced values. Treat partial scans as incomplete. Never delete solely on a scan.
2. With authorized Architecture writes, call project_edit with a fresh requestId UUID. Put op=foundation.update, id, revision and the patch fields directly on the operation. Use the observed string revision and existing system ID, or a fresh UUID and "0" for initial creation. Send only changed direction fields and full definitions of changed tokens. Use mode=preview for validation without persistence, or proposal.save for a requested alternative. On conflict reread and reconcile. Avoid resetting an existing system with a preset.
3. Read back the saved revision and the affected tokens. Check a representative Library component and Designs screen in the relevant themes, including a narrow viewport and interaction states when available. Reuse existing preview tools and inspect actual rendered results before claiming visual parity. State any unverified behavior.
4. Use history for version comparisons and restore only on request. For exchange use export with foundation.format set to json, css, dtcg or markdown and concatenate text in page order. JSON carries the full definition. Preview imports before saving.
