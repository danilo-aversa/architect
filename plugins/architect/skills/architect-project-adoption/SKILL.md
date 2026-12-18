---
name: architect-project-adoption
description: Start a new Architect project or adopt existing Work into a Project Execution Engine Plan. Reconstruct architecture from source and prepare handoffs.
---

# Adopt a software project

## Adopt project knowledge

When available, use [project intelligence](../architect-context/references/intelligence.md). Inventory visible records and links before creating anything. Preview moves, tag changes and cross-domain edits, retain stable IDs, then check affected endpoints and unresolved coverage. Never infer approval from a Ready task.

## Start or adopt a Plan

Check `project_status` when available. Create a Plan only for an authorized planning request and confirmed `no_plan`. Direction batches up to 32 related operations in `plan_update` with the current `projectRef` and a new UUID `requestId`. Give new entities distinct UUIDs, reference them within the batch and preserve returned revisions.

1. Use `createPlan` with `productGoal` and `targetDescription`. Use `putOutcome` and `putCriterion` for the [agreed acceptance criteria](../architect-software-design/SKILL.md). Use `adoptScope` only for approved scope. For later scope changes include `expectedScopeRevision` and a reason on each affected operation.
2. Use `putIncrement` for the nearest usable result. Prefer `attachWork` with the existing UUID and revision over creating duplicates. Use `createWork` for missing tasks. Link `criterionIds` and genuine dependencies via `putDependency` with `predecessorWorkId`, `successorWorkId` and `rationale`. Preserve unrelated tasks. For edits distinguish Work `revision` from `linkRevision`.
3. Check `next_work` in `peek` mode for planning alone. For execution continue with [coordination](../architect-coordination/SKILL.md).

## Understand the project

Start with the question the project must help a successor answer. For example, identify where a requested change takes effect, who owns the state and what must survive a retry.

Use the actual connected project. Check `project_overview` for general access or `current_chat` for a bound worker. Keep the source, Architect project, private data and any prototype distinct. For demonstrations, use an authorized isolated checkout and a separate workspace with versioned examples or synthetic records. Never switch an existing grant to populate a demo. If only read operations are available, provide the missing entries and clearly identify what remains unsaved.

For a bound handoff, reuse the active `current_chat` result and call `context_for_task` with the assigned UUID or supported displayed Work ID. Pass the identifier in `id`, even when the displayed label is called Work ID. To read a Knowledge body, use `get_knowledge({"id":"<record UUID>","revision":"<current revision>","bodyOffset":0})`. Omit `field` for a body with metadata. Use `field:"body"` for text alone only if the schema offers it. For section text use `get_document_section({"documentId":"<document UUID>","id":"<section UUID>","revision":"<section revision>","bodyOffset":0})` and read the returned `value`. Follow [the short retrieval routes](references/resume.md) when needed.

For a Register, use a known view, `columnIds` or supported `columnNames` directly in `query_register` with the case key as `query`. For unknown headings or older clients, resolve the columns together in `shared_register_info` and use the matching `items[].id` values.

## Reconstruct an existing behavior

1. Record the revision and the limits of the snapshot. Pick a representative journey and one difficult variant such as an unchanged value, a missing resource or lost confirmation. Follow the user action through its public interface, actual handler, state owner and visible result. Inspect the error or replay branch. Expand to other responsibilities when the journey crosses a boundary or the requested coverage requires it.
2. Check the latest applicable decision and explicit amendments. Trace the selected implementation from the entry point. A dependency, old guide or retained module may describe an inactive route. Preserve dated alternatives, stated reasons and unresolved conflicts. Avoid deriving intent from code.
3. Use `repository_overview` and focused `search_repository` results. A complete inventory can still exclude directories or have partial syntax, text or calls. When a symbol is missing, narrow to the exact file and a bounded text passage. Verify its fingerprint, generation and UTF-8 byte interval with `read_source`. Use a declaration range where available. Mark text-only evidence as such. A name match alone cannot establish runtime dispatch.
4. Save an entity for a responsibility, interface, data object or state transition that helps answer the question. Use precise directed relationships and explain the dependency. Connect facts to the entity and the entity to code through an `evidence` relationship with `targetKind=source`. Keep source snippets and absolute paths out of portable records. Verify a reverse lookup from a decision or section before expanding the map.

## Review a changed implementation

Start from the consumer. Use the linked source ranges in `context_for_task` to read the call and its import or receiver. Check `sourcesOmitted` on each linked component. Continue omitted links with `architecture_relationships` on its component, `targetKind="source"`, `offset=nextSourceOffset` and the displayed `generation` when available. Read the relevant part of the current declaration and check what still uses the former name. An older source link may still apply to just one consumer. For change impact, also look outside the edited directory for direct clients, tests and adapters. See [changing responsibilities](references/portable.md) for aliases, partial indexes and compatibility checks.

## Design a new behavior

When no implementation exists, start from the actor, outcome and invariants. Label proposed behavior and planned entities explicitly. Choose one useful path, a failure case, a consumer and a state owner. Define inputs, results, errors and who may see what. Compare alternatives against the same constraint. Exercise the smallest useful slice on synthetic data. Link implementation evidence only when code exists and record exactly which part was exercised.

## Make the result usable

- Keep rules, decisions, observations and open questions separately retrievable. Use a short functional journey and a technical section with stable IDs. Put repeated cases in a Register and an explanatory sequence in a diagram Content Block. A map answers dependency questions. A sequence explains order, retries and failure. Reuse shared references.
- Use project vocabulary for the user-facing concept and retain the actual identifier for search. Distinguish an object, its current revision and a transient interaction with it.
- Prototype a decision that is still open. Use the existing Lab catalogue or a small editable study. Check an actionable state and the failure or recovery state against observable outcomes. A prototype demonstrates the proposed interaction. Test domain behavior separately.
- For a multi-agent request, give each owner a usable result and a boundary. Link the Work Item to the relevant entities. Include both the observed behavior and the proposed change by their Knowledge UUIDs so a successor can compare them directly. Keep conversation turnover independent of ownership. See [resumption and measurement](references/resume.md) when testing continuity or reducing retrieval cost.
- For export, import or a source change, follow [portable projects and source changes](references/portable.md). Update only affected records on subsequent passes.
