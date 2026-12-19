# Design choices

Apply [project Foundations](foundations.md) before choosing visual defaults or introducing a new pattern.

Use when designing, reviewing, prototyping or changing an interface. The project's current design system is the source of declared design intent; source files are authoritative for implementation.

1. Establish the user goal, screen/flow, state, task, surface, input modality and viewport constraints. Use search_architecture with domain=ui, targeted query or specific context facets. Start with current records, exact canonical keys and applicable scenarios, not a full catalogue dump.
2. Retrieve get_architecture_entity(field=model) for each relevant record and its exact revision. Read Preferred/Allowed/Avoid/Not applicable directives, rationale and exceptions. Distinguish variants and components with similar appearance but different semantics. Do not treat a matching facet as an automatic recommendation when directives conflict.
3. Reuse a suitable existing pattern, tokens and layout. Inspect its actual code evidence if needed; a declared source reference or prototype does not prove implementation. Write local components in the prototype source whenever needed. Publish a reusable definition only when it has a concrete consumer.
4. Save studies as structured alternatives with explicit evaluation criteria, observations and a chosen alternative when decided. Pin a saved prototype entity ID and revision. Use historical=true with the exact revision to inspect a preserved prototype; keep alternatives and rejected rationale. No mandatory approval workflow.
5. New interactive designs use a saved editable source tree. Gallery presents the sandboxed web application, native declarative design or original image according to its actual source. A preview is evidence of the design at that revision.
6. Connect the selected reference to the real screen/layout, components, tokens, relevant decision and exact source evidence. Mark mismatches or stale fingerprints; do not overwrite declared design from observation.
7. When independently authorized for Architecture writes, use create/update_architecture_entity and create/update_architecture_relationship to persist structured studies, components, prototypes and links, then read back the returned revision. Preserve full models when editing, and use archive/restore rather than destructive deletion. If access is read-only, state what remains unsaved. Do not claim a write or an image read that did not occur. Respect scoped sharing, never expose private images or project data. Use explicit catalogue transfer for cross-project reuse.

Use Design format: goal / context / applicable catalogue IDs + revisions / directives and exceptions / proposal or alternatives / reference prototype / evidence and missing information. Use Delivery format after implementation: changed source references / affected catalogue records / actual verification / next action. Continue external development if Architect is offline; state the unsaved catalogue updates.

## Study a state transition

Pick a specific question for the preview. Exercise the transition in both directions where meaningful, including a loss of confirmation, stale data or an unchanged value. Check the visible consequence and what disappears. Keep private state out of the guest even when a control hides it. Use stable element anchors and the same saved revision for comparable steps. Record viewport, fixture, omitted dependencies and any manual findings. For source previews, choose a viewport advertised by `ui_list.sourceViewports`. Use `viewports` for installed desktop screens. Where available, `390x844` checks portrait CSS layout in Chromium. Touch, device hardware and mobile browser behavior remain untested.

### Review recorded evidence

For a review of saved results, [resume the assignment](../../architect-project-adoption/references/resume.md) and follow its linked Study. Read the model once per ID and revision. An empty choice leaves the decision open.

Use `get_architecture_entity` with the alternative's `entityId` as the prototype ID, its pinned `revision`, `historical:true`, `field:"model"` and `bodyOffset:0`. The alternative's own `id` identifies the option inside the Study. Two options can reference the same prototype at different revisions. Distinct root hashes identify different saved trees.

A worker may have model access even when its grant excludes a listed source or preview tool. Skip those calls if recorded cases and model identity answer the question. Attribute saved measurements to the original study. A model alone cannot confirm pixels or a replay.

### Interrupt, retry and resume

For an action that can invalidate work or reveal a previous state, try these checks on synthetic inputs.

1. Establish the initial value and the visible consequence. Separate a selection, a sent request and its last known confirmation when they can differ.
2. Interrupt the choice with new input, or deliver two replies in reverse order. Check what remains visible, what disappears and whether an obsolete action can still be applied. When supported, use `element` on the action and check `disabled` separately from its label.
3. Repeat the same request and compare the affected value as well as the receipt. Try a valid later action to show recovery. A local replay cannot establish durability after restart or what a remote viewer received.
   For an interrupted submission, present two histories with the same last known state. Check that the operator can tell a prior success from an absent receipt and an unsuccessful lookup. Verify which version a repeat would submit. Keep a failed lookup from offering an action meant for a confirmed absence.
4. Inspect the caption next to the value and the controls needed for the next action. An interaction can scroll a control into view. If simultaneous visibility matters, compare the whole frame at the shortest supported height for that task. Where available, compare `rect` with `documentRect` to spot a scroll. Vertical scrolling can be intentional. After scrolling, check that the visible anchor and a fixed landmark occur at their reported viewport coordinates in the same capture. A blank band or missing clicked control warrants a no-scroll comparison before diagnosing the layout. Record the viewport, scroll offset, actions and image discrepancy separately from the interaction outcome.
5. Give a successor the Work ID, case keys, starting state and one open boundary. Specify whether the assignment calls for a review of saved evidence or a new replay.

## Compare the same claim across alternatives

Use a revision-specific replay to describe each design. Then run one unchanged assertion of the intended outcome against each pinned alternative, with the same initial conditions and viewport. Record the first differing step and inspect the frame. Distinguish automatic layout findings, checks of the intended result and a person's or agent's direct inspection of the image. A receipt that matches a deliberately weak example can pass every step and still contradict the intended rule.

When two designs offer the same advice, keep the advice check fixed. Count clicks, explicit scrolls and assertions separately. Record any scroll caused by automation before measuring the result. If the advice moves above a comparison, check both panels and the full advice together at the shortest height. Keep the initial frame separate from any retry. Report a tie if both alternatives meet the criterion. A visibility check cannot establish comprehension.

For a total, compare the summary, the named rows and the next action. For example, disconnect one of two required recipients after the first confirms. Check whether the missing row is still counted, what the completion message promises and whether the operator can reconnect it. Verify the old reply and the replacement separately. Keep the product policy open if the required set is undecided.

The main-sidebar Lab contains Design Gallery and Design Library. Architecture contains structural models. Follow links between the two pages without duplicating records.
