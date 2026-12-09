---
name: architect-ui-ux
description: Study and design software interfaces using Architect's Architecture UI/UX catalogue; find applicable components, patterns, layouts, usage scenarios, prototype references and implementation evidence.
---
# UI/UX design and preservation

Use when designing, reviewing, prototyping or changing an interface. The project's current design system is the source of declared design intent; source files are authoritative for implementation.

1. Establish the user goal, screen/flow, state, task, surface, input modality and viewport constraints. Use search_architecture with domain=ui, targeted query or specific context facets. Start with current records, exact canonical keys and applicable scenarios, not a full catalogue dump.
2. Retrieve get_architecture_entity(field=model) for each relevant record and its exact revision. Read Preferred/Allowed/Avoid/Not applicable directives, rationale and exceptions. Distinguish variants and components with similar appearance but different semantics. Do not treat a matching facet as an automatic recommendation when directives conflict.
3. Reuse a suitable existing pattern, tokens and layout. Inspect its actual code evidence if needed; a declared source reference or prototype does not prove implementation. If no suitable design exists, identify the gap and propose a reusable component/pattern or a study rather than a local style override.
4. Save studies as structured alternatives with explicit evaluation criteria, observations and a chosen alternative when decided. Pin a saved prototype entity ID and revision. Use historical=true with the exact revision to inspect a preserved prototype; keep alternatives and rejected rationale. No mandatory approval workflow.
5. Native prototypes are bounded declarative controls, theme/width previews, simulated screen transitions and image annotations. They are local simulations, not a real application or test result. Arbitrary React/HTML/JS stays in an external development environment and is linked by source reference; never execute imported code in Architect.
6. Connect the selected reference to the real screen/layout, components, tokens, relevant decision and exact source evidence. Mark mismatches or stale fingerprints; do not overwrite declared design from observation.
7. When independently authorized for Architecture writes, use create/update_architecture_entity and create/update_architecture_relationship to persist structured studies, components, prototypes and links, then read back the returned revision. Preserve full models when editing, and use archive/restore rather than destructive deletion. If access is read-only, state what remains unsaved. Do not claim a write or an image read that did not occur. Respect scoped sharing, never expose private images or project data. Use explicit catalogue transfer for cross-project reuse.

Use Design format: goal / context / applicable catalogue IDs + revisions / directives and exceptions / proposal or alternatives / reference prototype / evidence and missing information. Use Delivery format after implementation: changed source references / affected catalogue records / actual verification / next action. Continue external development if Architect is offline; state the unsaved catalogue updates.

## External implementation review

When the separate UI/UX Lab is configured, use ui_list and ui_inspect to select relevant states, then ui_screenshot to view actual pixels. Where the operator enabled fixture execution, use ui_capture for a targeted predefined scenario or ui_run_tests for a wider audit. Keep fixture and desktop reports distinct. A baseline comparison is evidence of change, not automatic design approval. Compare visible implementation against the applicable catalogue directives, fix defects externally, repeat captures, and attach selected fingerprinted .evidence.json manifests to revisioned Prototype records using the native import editor. Do not claim to have seen images if the client did not return image content. Do not assume the separate Lab is connected just because Architect MCP is connected. See docs/UI-UX-LAB.md in Architect's repository.
