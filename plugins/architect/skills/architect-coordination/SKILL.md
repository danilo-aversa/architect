---
name: architect-coordination
description: Use Architect Project Execution Engine for solo or multi-agent planning, next work, dependencies, claims, recovery and chat handoffs.
---
# Work division and chat coordination

## Project Execution Engine

On a general grant use `project_query` view handoff for a fresh conversation when available. Ready describes prerequisites only. Direction can declare an external block without claiming work via `plan_update` operation `setBlock` with id, revision, linkRevision, reason, resumeWhen and optional owner, scope and reference. Resolve using `resolveBlock` with both current revisions and reason. Define a separate criterion per exact verification scope and repeat its scope in evidence.

For planned work, use the same procedure in Local and Remote, even for one AI. Check the tools exposed by the selected grant. A bound worker starts with `current_chat` and stays within that assignment. Use `project_status` for orientation or reuse the current `projectRef`. A missing tool can mean restricted access. Only `no_plan` confirms that there is no plan. Use ordinary Work for unlinked tasks. A plan never expands authority to execute or publish.

- **Review only.** Use `next_work({"mode":"peek"})` for a recommendation. No claim is taken.
- **Execute.** Call `next_work` with `mode:"take"`, `projectRef` and a fresh UUID `requestId`. If the user named a task, supply its UUID as `workId` and respect that boundary. Only a returned `Work` packet starts the task. Use its objective, rules and inputs, then [report the result](../architect-engineering-delivery/SKILL.md). Skip separate `start_assignment`, `deliver_assignment` and duplicate Work status writes for this path.
- **Resume.** Use `mode:"resume"`, `projectRef` and `workId`. Direction supplies the original private `claimId`. A successor checks the current assignment with its own grant. Keep claim IDs out of handoffs. Retry a lost write only with identical payload and request ID on the same connection. After a restore or project switch, refresh identity and review outstanding claims.

### When the engine returns an Action

- `plan`, `scope_decision`, `inspect_or_plan` — inspect the specific gap and existing implementation. Direction updates the [authorized scope and nearest increment](../architect-project-adoption/SKILL.md). Ask only for an unresolved product decision that affects the request.
- `verify`, `create_candidate`, `repair` — check the criterion, identify the actual deliverable or address the observed failure. Reuse an existing implementation where possible. Skip polishing already covered behavior.
- `reconcile_result` — compare the delivered output with current prerequisites. Direction can submit `reconciliation` with current Work and dependency revisions and a `resultBasis` or `references` after confirming applicability. Otherwise plan the required change.
- `active_elsewhere`, `external_block`, `recover` — leave live ownership intact. Continue independent authorized work. Direction uses `plan_update` with `recoverClaim` only for confirmed abandonment or restore, or `resolveBlock` when conditions change. Supply Work UUID, current revision and reason.
- On `NoAccess`, respect the grant. On `Complete`, stop selecting tasks for this scope. For a narrower user request, stop when that request is fulfilled.

## Work division

Use only the current relevant WorkItems, available slots, active assignments, dependencies and latest deliveries. Do not reload archived conversations or all task histories.

Direction owns coordination of work allocation. Keep responsibility boundaries coherent (e.g. desktop, data, repository, interface), not one chat per function or tiny task. Split by usable increments with explicit integration points. Assign a substantial objective, necessary scope, relevant links, concrete result, real dependencies and next action. Use no more active chats than the work warrants; prefer stable ownership and direct coordination. Do not duplicate assignments or create another chat merely for certification.

When the user uses the Chat Coordinator (including via Architect Remote):
- Slot identity is permanent; Conversation ID identifies a particular chat; Work ID identifies work. Use stable IDs, not display names. Read one current slot or a filtered availability list. Reserve only Free slots atomically; never reassign Reserved/Busy/Suspended without explicit user/Direction recovery. The registry tracks availability, not code execution permission.
- Record Busy when starting a coordinated assignment if that convention is enabled. Record one concise Delivery, outcome and release together at completion, including partial/failed work. Report the actual persisted result; do not perform redundant readbacks. If a chat cannot finish, record what is usable, the real blocker and next action.
- A successor inherits the slot, current work/assignment, responsibility, relevant references and latest delivery; preserve old conversation authorship and history. Use the actual rollover operation when available; do not overwrite history or fabricate a new identity. A former conversation must not modify the active slot. On a reused slot, check the current assignment and linked Work IDs before attributing a previous delivery. Write a handoff that separates the requested action now from the next experiment.
- When a dependency is missing, coordinate directly with its owner; proceed with independent increments. Avoid artificial serial gates. A task is not completed until the requested behavior is actually available; report partial progress as such.
- Do not claim to open, message or autonomously control other ChatGPT conversations unless a real supported tool performs it. Provide a ready-to-send Assignment or Handoff when direct delivery is unavailable. Distinguish saved assignment from communicated assignment.

Use Assignment, Delivery, Handoff and Status templates in architect-communication. User-facing replies may be in the user's language; persisted project-facing artifacts follow project language. Keep history accessible by reference, not pasted into every handoff.

## Resume without the previous conversation

For a bound worker start with `current_chat`. An `assignmentBriefExcerpt` can end mid-instruction. If the full brief matters, request `current_chat` with `field:"assignmentBrief"`, the slot revision and `bodyOffset:0`. Read `value`. A brief citing one exact Requirement can lead straight to its body. Pass its ID, revision and `bodyOffset:0` to `get_knowledge` for `body`, or use the supported `field:"body"` for `value`. Follow `nextOffset` at the same revision. For broader task context pass the linked UUID or supported Work ID to `context_for_task.id`. Skip work lists for known items.

Give a successor the unresolved question, a case that distinguishes the alternatives and the next action. Link the responsible component to the Work Item where supported. Split independent results, such as a domain check and a UI study. Each owner should identify what the other can reuse.

When work depends on a changing set, hand over the selection rule and the last observed members or keys. Label the observation with its scope. The successor checks what changed before acting. Preserve the earlier outcome and reopen any choice whose inputs changed. A page offset or pending confirmation alone cannot carry that decision across conversations.

On a bound successor, verify the live assignment in `current_chat`. When `deliveryForPreviousAssignment` is true, the result belongs to an earlier assignment on this slot. Start a Reserved assignment or resume a Busy one. Never replay a predecessor's pending write with a new identity. For isolated drills see [the measurement recipe](../architect-project-adoption/references/resume.md).

For a design handoff, link the observation, proposal and responsible component. Name the shared register, its case keys and exact headings. Label a saved view separately. When citing a test, verify that the marker occurs in the named file on the recipient’s revision. A register may combine unit and integration cases. Follow the linked range to the assertion and name any essential helper. If the file cannot be checked, label the case as a register reference. If a separate document matters, give its title or section ID. Say whether the task needs the recorded Study comparison, the prototype source or a new replay. Match this to the worker's actual access.

Check that a successor can reach the decisive evidence through the assigned scope. If a linked section is optional and outside it, point to an accessible observation and decision. If it is essential, identify the missing source and continue independent checks. Avoid duplicating an entire document in the brief.

For a source-dependent assignment give one verified path and marker. On a worker connection inspect the top-level `current_chat.repositoryShared` when present. False means this connection lacks repository sharing. Use other visible evidence and identify the gap. True still requires a matching file and revision. If omitted, use the first needed lookup to check access. A small budget can omit the flag even when the handoff fits. Stop after a sharing denial. In an isolated rehearsal, finish indexing before issuing the test connection. Record any source details supplied by the coordinator separately from the worker’s own reads.

Keep revision values in their returned JSON type when quoting a brief. A numeric-looking string such as `"1"` must stay quoted on a client that expects a string. Identify whose revision it is. The slot, Work Item and linked Requirement can all have different revisions.

For parallel implementation, give each owner the shared contract ID and revision, their files and the exact boundary they consume. Include the provider's exported function, argument order, missing result and error precedence when relevant. Assign the joint scenario to a reader who can derive the expected outcome from the contract independently. Distinguish files delivered, checks actually run and behavior observed together.

## Coordination without a Plan or for unlinked Work

Direction and workers use distinct grants. The user explicitly configures the corresponding conversation; do not infer identity from a chat label or tool availability. Direction uses list_chat_slots, get_chat_slot, save_work_item and reserve_chat, with exact current slot/conversation/revision and client UUID requestId. When editing a Work Item, send its UUID, revision, requestId and only the fields to change. Creation requires all eight authored fields. Reserve Free slots only. A worker starts with current_chat. Pick a linkedWorkIds entry by title and use its workId directly in context_for_task. Read a missing title with assigned_work and field=title. If the assignment list is omitted, increase the budget. Use start_assignment only while Reserved and deliver_assignment to record the outcome. Delivery and release are atomic; partial/failed/interrupted work is still released. Use stable IDs and exact revision; retry only the same request ID and payload after uncertain delivery, then read the current slot for live state. Handoff is a deliberate desktop operation; it revokes subsequent predecessor calls. A successor needs its own grant. Check handoffNote in current_chat or the assigned task’s chat. For handoffNoteOnRequest, read current_chat with field=handoffNote at the slot revision. Do not use a general project grant to impersonate a worker. If a capability is unavailable, provide the concise record for the user to enter. Availability is informational and never authorization to modify code.
