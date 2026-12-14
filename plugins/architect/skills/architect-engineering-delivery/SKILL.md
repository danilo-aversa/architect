---
name: architect-engineering-delivery
description: Guide implementation, debugging, functional verification, integration, and reporting of software changes using Architect project knowledge and isolated prototype evidence.
---
# Functional engineering

For a fixture-based claim, identify the exercised boundary, inputs, observable output and relevant side effect. Name the substituted clock, adapter or storage if it changes what the result proves. Keep domain checks, rendered interactions and live deployment evidence separate. For cost comparisons, require the same answer and report the size unit, calls, retries and user interventions.

For a process interruption test, distinguish the exit point from the effect observed after reopening. Keep the fault injection in the test child. Verify which real operation ran, that no response reached the caller and that the next process read the intended store. A clean process exit cannot establish behavior under power loss. For a migration, exercise an earlier writer on the upgraded data as well as a fresh writer on older data.

For a renamed or moved operation, check direct callers and existing tests outside the changed directory before concluding that clients still work. Compare unchanged assertions on both revisions. If a method is retained as a forwarding entry, exercise both the old and new entry on the same boundary case. Report signature compatibility separately from any change in behavior. See [consumer checks](../architect-project-adoption/references/portable.md) when the call index is partial.

When the user asks for software implementation, investigate actual existing behavior and relevant design first. Use authorized GitHub, editor, coding and testing tools outside Architect. Architect Lab executes sandboxed design prototypes. Production builds, tests and publication use the project toolchain.

- Build the smallest working vertical increment; wire it to real consumers. Reuse existing functional pieces, keep interfaces small, avoid speculative abstractions. Prefer direct fixes over additional control infrastructure.
- Debug from reproducible symptoms and actual logs/code, not conjecture. Validate the changed behavior with ordinary tests or a real usage scenario; prioritize fixing real issues. Apply normal security/data integrity practices proportionately, not a custom proof pipeline.
- For a storage restore, exercise the supported read path while a committed change and a pending write coexist. Check the restored contents after the writer finishes. Include a missing-file case to catch accidental creation by a writable open. Use disposable fixtures.
- Integrate usable compatible changes promptly according to project policy. For Architect's own development use MAIN-FIRST: do not leave working increments unintegrated while waiting for unrelated work. Respect user-defined branch boundaries and active production use.
- Measure performance before claiming improvements; use incremental background work, bounded data and appropriate native hot paths when justified. State exact limitations of testing, platform and environment.
- Record only material changes, decisions and next actions in Architect, referencing actual commits/PRs/paths. Do not create parallel reports, certification records or administrative blockers. If independent work remains possible, continue it within the current task.

Use Delivery for work performed, Defect for a discovered issue, Status for a recap. Never claim a build, release, test or update that did not occur. If Architect is offline, continue permissible work and clearly identify the knowledge update that remains unsaved.

## Reporting planned Work

For a packet from `next_work`, send one `work_result` with its `projectRef`, `subject.workId`, `claimId`, `workBasisRevision`, `dependencyBasis` and `workRevision` as `expectedWorkRevision`. Add a fresh request UUID, actual result kind, summary and stable output reference. Record the next action for unfinished Work. For a block, explain the cause and when work can resume. Check the receipt for stale inputs.

Report each observation with a UUID, criterion ID and revision, result, evidence kind, observation and reference. For working evidence identify the tested subject and impact generation. Use `afterChange` for evidence gathered against the changed output. A completed Work Item alone cannot prove its criteria. For a separate verification, use `subject.criterionId` with `resultKind` set to `verification`. Identify the immutable candidate by `candidateId`. Carry an Increment pass forward only with `carryFrom`, a reason and evidence of unchanged behavior. Test Target criteria on the candidate itself. Report product completion only when the current candidate covers all included criteria.

## Proportionate verification and mandatory requirements

Use path-scoped checks for ordinary commits; integrated desktop smoke after meaningful cross-layer changes; installers for releases; benchmarks/network diagnostics only when useful. Continue independent work rather than waiting on unrelated jobs. Preserve explicit project requirements, especially user-configured storage and data ownership. A requirement is not satisfied by documenting it or exposing a setting that does not actually persist. Verify the actual behavior and identify remaining limitations.
