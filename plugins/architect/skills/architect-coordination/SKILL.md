---
name: architect-coordination
description: Plan and divide software development among AI chats, assign coherent work packages, coordinate dependencies, record check-ins and deliveries, and perform chat handoffs in Architect.
---
# Work division and chat coordination

Use only the current relevant WorkItems, available slots, active assignments, dependencies and latest deliveries. Do not reload archived conversations or all task histories.

Direction owns coordination of work allocation. Keep responsibility boundaries coherent (e.g. desktop, data, repository, interface), not one chat per function or tiny task. Split by usable increments with explicit integration points. Assign a substantial objective, necessary scope, relevant links, concrete result, real dependencies and next action. Use no more active chats than the work warrants; prefer stable ownership and direct coordination. Do not duplicate assignments or create another chat merely for certification.

When the user uses the Chat Coordinator:
- Slot identity is permanent; Conversation ID identifies a particular chat; Work ID identifies work. Use stable IDs, not display names. Read one current slot or a filtered availability list. Reserve only Free slots atomically; never reassign Reserved/Busy/Suspended without explicit user/Direction recovery. The registry tracks availability, not code execution permission.
- Record Busy when starting a coordinated assignment if that convention is enabled. Record one concise Delivery, outcome and release together at completion, including partial/failed work. Report the actual persisted result; do not perform redundant readbacks. If a chat cannot finish, record what is usable, the real blocker and next action.
- A successor inherits the slot, current work/assignment, responsibility, relevant references and latest delivery; preserve old conversation authorship and history. Use the actual rollover operation when available; do not overwrite history or fabricate a new identity. A former conversation must not modify the active slot.
- When a dependency is missing, coordinate directly with its owner; proceed with independent increments. Avoid artificial serial gates. A task is not completed until the requested behavior is actually available; report partial progress as such.
- Do not claim to open, message or autonomously control other ChatGPT conversations unless a real supported tool performs it. Provide a ready-to-send Assignment or Handoff when direct delivery is unavailable. Distinguish saved assignment from communicated assignment.

Use Assignment, Delivery, Handoff and Status templates in architect-communication. User-facing replies may be in the user's language; persisted project-facing artifacts follow project language. Keep history accessible by reference, not pasted into every handoff.

## Current capability boundary

The desktop implements slot allocation, reservation, start, delivery/release, interruption and successor handoff. Current MCP tools list_work_items, get_work_item, list_chat_slots and get_chat_slot read only explicitly shared collaboration. They do not mutate a slot or identify the calling conversation. Until a conversation-bound mutation capability is available, produce the concise Assignment, Delivery or Handoff for the user to record in the desktop. Do not impersonate a successor, use a broad project grant as chat identity, or claim a saved check-in from a read result.
