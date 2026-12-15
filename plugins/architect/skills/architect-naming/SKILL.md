---
name: architect-naming
description: Maintain consistent terminology, identifiers, naming conventions, code and API vocabulary, record titles and UI language across Architect-managed software projects.
---
# Naming and terminology

For Project Execution Engine calls, preserve exact schema spelling and case. Use the Work UUID in `workId` for `next_work` and `subject.workId` for `work_result`. Keep the display number such as `W-0015` for human references. Distinguish the claim, delivery, output and candidate identities.

When a module name reflects an older architecture, check the selected call path before naming the current responsibility. Record the domain term, actual identifier and the scope in which the old name still applies. Distinguish the state owner from the transport, and a draft from its published revision.

Retrieve the project's current naming/language conventions or glossary entries only for the affected domain. Follow existing canonical terminology rather than inventing synonyms. If no convention exists, use the baseline below and propose a reusable decision when the choice has broad impact.

- Canonical project records and UI/API labels default to English; respond to the user in their language. Explicit project locale/style and user instructions take precedence. Do not translate stable identifiers, file paths, code symbols, enum keys, API names or official product names.
- Use singular nouns for domain entities; clear verb + object for actions; unambiguous responsibility names for modules. Follow existing language/framework conventions for source names (Rust snake_case functions, PascalCase types; TypeScript camelCase functions/variables, PascalCase types/components; kebab-case package/skill IDs); do not mechanically rename established APIs.
- For a case cited outside its register, include the project, register and case key. Before extending a numbered series check the proposed keys in the shared register. Lab observations can use numbers absent from test files. Preserve published references and rename only new collisions. A read checks the visible scope at that moment and reserves nothing.
- Keep immutable machine IDs separate from readable labels. Use existing Work IDs, component IDs, decision IDs, slot IDs and conversation IDs; only the authoritative data service allocates IDs, or a supported client-generated ID when required. Display names are not identity.
- Name what each version identifies and when it can repeat. A review version can survive a receipt correction. An input fingerprint can survive a changed result. A local send number can repeat after restart. Qualify ambiguous labels in the contract and the UI, such as “Review version”, “Receipt digest” and “Previous send”.
- Qualify time by event when two readings can differ. Use “Proposed time”, “Confirmed at” and “Saved due time” for the distinct values. Distinguish an observed sender from the selected sender. Preserve “No confirmed scene” separately from “Blackout” when zero is a valid observation.
- Name counts by what was measured and who holds it. “Answers shown”, “Answers on this device” and “Permitted positions” can differ on one page. Count repeated positions separately from unique requests. For copied records distinguish the item version, the selected desk and the selection number.
- Use one canonical term per concept, distinguish concepts that have different semantics, record aliases and deprecated terminology as mappings rather than duplicate records.
- Availability: Free / Reserved / Busy / Suspended. Work status: Open / In progress / Done / Archived. Delivery outcome: Completed / Partial / Failed / Interrupted. Do not conflate these axes. Blocked is a description of a blocker, not a valid delivery outcome; use Partial, Failed or Interrupted according to actual work. Translate display labels consistently if the project locale requires it; never change the underlying enum by translating it.
- Titles: concise and descriptive, no vague 'final', 'new', 'latest', 'certified', or version suffix unless part of an actual release. Respect established identifiers and historical wording. No mass rename without request.

For a new convention, return the proposed canonical name, meaning, affected scope, rationale and aliases using the Decision template. For an existing convention, just apply it.
