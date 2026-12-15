---
name: architect-software-design
description: Design software features, architecture, data models, interfaces, technical decisions, migrations and project roadmaps with proportionate engineering and reusable components.
---
# Software design

For a shared execution Plan, translate agreed behavior into `plan_update` operations. Classify outcomes as `Included`, `Deferred`, `Excluded` or `Unresolved`. Give each Included outcome observable criteria with `outcomeId`, `statement`, `verificationBasis` and `evidenceKind`. Include at least one `Target` check on the deliverable. Use `Increment` for reusable component checks. Separate a missing verification from missing functionality. Model only prerequisites that actually constrain execution.

Start from the user problem and actual existing architecture, not a speculative subsystem inventory. Apply functional-first and main-first unless the project has an explicit different integration strategy.

- Establish goal, user workflow, scope, constraints, existing behavior and important unknowns. Read only related Architecture, Knowledge, decisions and source evidence.
- Challenge assumptions and compare meaningful alternatives when the choice affects maintainability, performance, cost or security. Prefer the simplest design that delivers the required behavior. Reuse existing code/components and established libraries; do not invent frameworks, parallel stores or approval layers without a concrete reason.
- Specify responsibilities and boundaries, data ownership, interfaces, dependencies, state/failure behavior and migration/backward compatibility only where relevant. Identify source-of-truth and consistency needs. Keep declared design separate from observed implementation.
- Address performance, security, accessibility, persistence and recovery proportionately. Distinguish goals from measured results. Record a decision with rationale and alternatives when it changes the project's direction; link it to affected components and WorkItems.
- Break the design into usable vertical increments with concrete user-visible outcomes; identify real dependencies and parallel work. No preventive certification, compulsory readiness paperwork or blanket hardening before functionality.
- If asked to implement, use the authorized development tools outside Architect and integrate/test actual behavior. Architect records only significant results.

Use the Design or Decision template in architect-communication; for a small change, include only relevant fields. For delegation use architect-coordination. Never claim an implementation exists solely because it was specified.

## Check a proposed change against actual state

Trace the action from the consumer to the authoritative transition and back to the displayed result. Compare preconditions, visible values and side effects. An unchanged field can still accompany deletion of pending work. A selected item can differ from a published item. Check one such boundary with the real service or reducer when available and label any substituted dependencies.

For a new product, start with one user-visible outcome and one invariant. Model the owner, consumer, failure result and smallest useful interaction. Keep unimplemented entities Planned. For a full project reconstruction see [project adoption](../architect-project-adoption/SKILL.md).

For a delayed action, move a change of permission across the last handoff the sender controls. Compare what was prepared, queued and received. A lost acknowledgement and a failed send can look alike to the sender. For a replacement store, try an unused earlier command against a fresh store and an exact restored copy. State what independent evidence survives each case.

When two editors change a shared operation, field or state, compare the proposed change against the latest item and its dependencies. Use [concurrent contract edits](references/concurrent-edits.md) for stale revisions, renames and uncertain saves.

When a change affects persisted requests, compare historical responses as well as current state. Test an earlier reader and writer separately, before and after the first changed response. See [compatibility during a migration](references/compatibility.md) for a focused experiment.

For an expired receipt, a reused verification, a missing recipient, a lost reply or a restart, trace the real command and compare it with the proposed guarantee. Use [recovery after interruption](references/recovery.md) to choose a counterexample and define the evidence a successor needs.

## Existing UI libraries

If the project declares a canonical UI library, inspect its public component API and tokens before writing renderer code. Reuse primitives and composed elements; put missing reusable variants in that library, not local CSS or copied controls. For Architect itself, use the recovered Workbench React/Foundation library via `apps/desktop/renderer/ui/index.ts`, follow `docs/UI-LIBRARY.md`, and run `npm run test:ui` for renderer changes; use packaged functional smoke for significant integrated changes. Do not trigger complete builds on minor changes. The tests reject raw DOM in feature JSX, private imports and styling bypasses without a legacy baseline. Do not treat UI compliance as authorization to develop.

Use structured Architecture models for data fields, interface/contract operations, event payloads, state machines, technologies and UI patterns; assign stable field/state IDs and declare associations/cardinality explicitly. Do not infer implemented behavior from a declared model. A shared architecture model is retrieved by get_architecture_entity with field=model and a byte window; preserve exact revision when continuing.


## Lab catalogue

Reuse relevant models already retrieved at the current revision. For missing design evidence, use search_architecture with domain=ui, a canonical key or context facets (surface, task, state, viewport, modality), then get_architecture_entity(field=model) for the exact revision. Inspect usage directives including Avoid and exceptions, not just component names. Reuse an applicable current design; link source evidence and chosen prototype revision. If no suitable design exists, propose a reusable UI pattern, study or prototype. Treat previews as simulations, never proof of implementation. When Architecture write sharing is enabled, save the authored entity and relationships through the revision-aware Architecture mutation tools; otherwise use authorized local editing and report unsaved work. Never bypass a grant. Use the isolated Lab preview for source-based designs and the matching renderer for earlier designs.
