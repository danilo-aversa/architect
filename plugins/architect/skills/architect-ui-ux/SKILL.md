---
name: architect-ui-ux
description: Design an interface in Architect, define Foundations and design tokens, use project styles in Library and Designs, organize Library and Designs with folders and tags, exercise software in Lab Runtime, diagnose regressions, review Lab captures, edit source prototypes or acquire an application.
---
# Choose the Lab operation

For live project execution, multi-client testing, diagnostics or comparisons with Designs, follow [Lab Runtime](references/runtime.md) and use lab_runtime. If missing, use project_query view=runtime profile=guide.

Before creating a component or screen, check the project index for reusable work. Follow [Lab organization](references/organization.md) for Library and Designs folders, tags, favorites, ordering and duplicates.

Before creating or styling Library components or Designs screens, read the current project's Foundations and reuse its variables, components and layout. Follow [Foundations](references/foundations.md) for the MCP workflow, field-by-field design decisions, inheritance and verification. When the request includes a design system, populate the applicable sections, preview impact and audit themes before saving authorized changes. Keep narrow edits local.

For a planned UI criterion, record the actual viewport, interaction, observed behavior and artifact reference in the [execution evidence](../architect-engineering-delivery/SKILL.md). Distinguish a Lab prototype from the deliverable named by the criterion.

Identify the question and what is being shown. Reuse an established project and the selected connection. Check `project_overview` after a project switch or when scope is unclear. Local and Remote can expose different arguments, permissions and capture IDs. Never reuse capture IDs across grants.

| Request | Shortest supported route |
| --- | --- |
| See a saved capture | Use `ui_screenshot` with its ID on the same connection. Read the PNG content alongside metadata. Skip a new render unless state, revision or conditions changed. |
| Create or edit a design | Use [source files and interactions](references/source.md). For an existing file, read only the target range and hash before a revision-pinned patch. |
| Inspect a saved executable design | With ID and revision, call `ui_source_preview` for exactly the requested operation. Use `status` for build or scenario discovery, `capture` for visual evidence or `inspect` for measurements when offered. [Source files and interactions](references/source.md) |
| Trace an F1 selection | Start with `resolve_prototype_element`. Verify revision, instance, hash and range before reading source. [Anchors and edits](references/source.md) |
| Reproduce an installed screen | Reuse scenario, viewport and theme from this build’s `ui_list`. Use `ui_capture` for a synthetic screen. Inspect the returned capture ID directly. [Native review](references/native.md) |
| Import or update a repository interface | Check for `acquire_prototype` and the specific operation before requesting source. [Acquisition and patch export](references/acquisition.md) |
| Resume an interaction study or test an interruption | For an assigned review, [recover the current task and case keys](../architect-project-adoption/references/resume.md). Follow the linked Study and its [pinned alternatives or interaction checks](references/design.md). |
| Design a screen or choose a component | Search `search_architecture` in the UI domain for the applicable pattern. Read the exact model and usage directives for relevant matches. [Design choices](references/design.md) |
| Edit saved frames, nodes or an external library | Check the actual model first. Use [native spatial layouts](references/spatial.md) or [the external UCS library](references/external.md). |

## Compare like with like

Use a saved ID and revision, theme, viewport and scenario. For source layouts choose a supported `sourceViewports` preset when available. `viewports` describes installed screen fixtures. A portrait CSS viewport does not establish touch or device behavior. A synthetic fixture cannot establish live project state.

Check the requested transition and the resulting state. For a visual claim inspect the actual image. For a requested interaction verify its receipt. A successful response or zero findings alone cannot establish either. Reuse a matching capture and page its findings via `ui_inspect` instead of rerunning the scenario.

Hold the user expectation fixed across revisions. Try identical labels with different consequences, such as a historical receipt alongside a later schedule, or an active channel with no selected scene. Check pending work, current confirmations and which step distinguishes the revisions. Identify live and replayed results. Open any details the decision depends on and verify their values and reset behavior.

Pair a result heading with independent evidence from the same run, such as a retained count or the desk holding a receipt. Check zero, one and several when possible. Inspect wrapping and singular wording on the narrow capture. If the wording changes, preserve the original comparison and add a separate check for the new revision.

For a delayed decision, record the preview, the state just before confirmation and the saved outcome. Check both the message and the displayed values against the data for that same case. For competing senders, compare an empty observation with an explicit zero and identify who supplied the returning scene.

For a resumed action, identify the historical result and the current item separately. Show what an interrupted check could still establish, what needs a new read and what would create a new action. Compare an absent result with an unavailable or conflicting history. Verify that inspection alone leaves state unchanged.

## Adapt to the client

Check the client's exposed inputs before sending optional fields. If `parameters`, `steps` or `element` is missing, a basic capture can still answer a layout question. For an interaction that needs those fields, identify exactly what could not be exercised. Never silently change the test. For a suspected mismatch, compare the [Lab contract and diagnostics](references/source.md) once. A missing tool does not justify changing projects, installing a second connection or resetting the tunnel.

Use only granted operations. Save requested design edits at the observed revision and check the returned revision. A design remains distinct from production code. Report the observed result and remaining uncertainty in the user’s language.
