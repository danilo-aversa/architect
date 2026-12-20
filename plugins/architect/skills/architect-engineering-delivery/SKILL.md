---
name: architect-engineering-delivery
description: Implement and verify software changes using Architect. Report Project Execution Engine work_result, checkpoints, blockers, candidate evidence and completion.
---
# Functional engineering

For live checks use [Lab Runtime](../architect-ui-ux/references/runtime.md) when available. Run only authorized profiles, verify observable behavior and link outcomes to the relevant Work and criterion.

## Deliver planned Work

For an execution mandate with a shared Plan, [take or resume the assigned Work](../architect-coordination/SKILL.md) before starting. Use `work_result` for the packet. Copy `projectRef`, `claimId`, `workBasisRevision` and `dependencyBasis`. Map `workId` to `subject.workId` and `workRevision` to `expectedWorkRevision`. Add a fresh UUID `requestId`, `summary` and `resultKind`.

- `Completed` records output. Use a stable `outputBasis` or `resultBasis` identifying what successors consume. Preserve it for identical output across deliveries. Include real references.
- `checkpoint` keeps the claim. Use the returned `workRevision` for the next report. Supply `nextAction` for every unfinished result, including `Partial`, `Failed`, `Interrupted` and `Blocked`. For `Blocked`, add `blocker.cause` and `blocker.resumeWhen`. Resume only when useful progress is possible.
- A worker needing an immediate follow-up check may send `releaseAssignment:false` on `Completed`. Check `claimReleased`, `stale` and `next`. A stale receipt records history. Refresh the affected basis before claiming success. Never resend a delivery as a new request to override a conflict.

### Verify the deliverable

Direction selects the actual output with `plan_update` operation `setCandidate` and `candidate` containing a fresh UUID `id`, immutable `identity` and `reference`. For a separate check use `work_result` with `projectRef`, fresh `requestId`, `subject.criterionId`, `resultKind:"verification"`, `summary` and an `evidence` array.

Each observation needs a new UUID `id`, `criterionId`, `criterionRevision`, `evidenceKind` (`test`, `manual` or `artifact`), `result` (`Pass`, `Fail` or `Inconclusive`), `observation` and `reference`. Use `candidateId` for a candidate check. For working evidence specify the tested `subject` and observed `impactGeneration`. Only for a contributing change in the same report, use `afterChange:true` instead of an explicit generation.

Recheck Target criteria on each candidate. Carry a still-applicable Increment Pass using `carryFrom` and explain unchanged behavior in `observation`. Resolve failures with direct checks and the applicable evidence IDs in `resolves`. Distinguish observed, simulated and untested behavior. Report product completion only when `project_status` confirms `completion.complete` for the intended candidate or `next_work` returns `Complete` for it.

## Implementation

For a fixture-based claim, identify the exercised boundary, inputs, observable output and relevant side effect. Name the substituted clock, adapter or storage if it changes what the result proves. Keep domain checks, rendered interactions and live deployment evidence separate. For cost comparisons, require the same answer and report the size unit, calls, retries and user interventions.

For a process interruption test, distinguish the exit point from the effect observed after reopening. Keep the fault injection in the test child. Verify which real operation ran, that no response reached the caller and that the next process read the intended store. A clean process exit cannot establish behavior under power loss. For a migration, exercise an earlier writer on the upgraded data as well as a fresh writer on older data.

For a renamed or moved operation, check direct callers and existing tests outside the changed directory before concluding that clients still work. Compare unchanged assertions on both revisions. If a method is retained as a forwarding entry, exercise both the old and new entry on the same boundary case. Report signature compatibility separately from any change in behavior. See [consumer checks](../architect-project-adoption/references/portable.md) when the call index is partial.

When the user asks for software implementation, investigate actual existing behavior and relevant design first. Use authorized GitHub, editor, coding and testing tools outside Architect. Architect Lab provides prototype previews and locally approved Runtime profiles. Production builds, tests and publication use the project toolchain.

- Build the smallest working vertical increment; wire it to real consumers. Reuse existing functional pieces, keep interfaces small, avoid speculative abstractions. Prefer direct fixes over additional control infrastructure.
- Debug from reproducible symptoms and actual logs/code, not conjecture. Validate the changed behavior with ordinary tests or a real usage scenario; prioritize fixing real issues. Apply normal security/data integrity practices proportionately, not a custom proof pipeline.
- For a storage restore, exercise the supported read path while a committed change and a pending write coexist. Check the restored contents after the writer finishes. Include a missing-file case to catch accidental creation by a writable open. Use disposable fixtures.
- Integrate usable compatible changes promptly according to project policy. For Architect's own development use MAIN-FIRST: do not leave working increments unintegrated while waiting for unrelated work. Respect user-defined branch boundaries and active production use.
- Measure performance before claiming improvements; use incremental background work, bounded data and appropriate native hot paths when justified. State exact limitations of testing, platform and environment.
- Record only material changes, decisions and next actions in Architect, referencing actual commits/PRs/paths. Do not create parallel reports, certification records or administrative blockers. If independent work remains possible, continue it within the current task.

Use Delivery for work performed, Defect for a discovered issue, Status for a recap. Never claim a build, release, test or update that did not occur. If Architect is offline, continue permissible work and clearly identify the knowledge update that remains unsaved.

## Proportionate verification and mandatory requirements

Use path-scoped checks for ordinary commits; integrated desktop smoke after meaningful cross-layer changes; installers for releases; benchmarks/network diagnostics only when useful. Continue independent work rather than waiting on unrelated jobs. Preserve explicit project requirements, especially user-configured storage and data ownership. A requirement is not satisfied by documenting it or exposing a setting that does not actually persist. Verify the actual behavior and identify remaining limitations.
