# Architect AI plugins

Issue #13. Skills are a first-class product deliverable, available from the first development cycle. A skill is guidance, not an execution gate. The MCP service owns data access, scope and record mutation; it does not write or execute code. Follow the [context contract](CONTEXT.md).

## Shared skill library

[Canonical skills](../plugins/architect/skills/) — all distributions use the same files:
- [architect-project-adoption](../plugins/architect/skills/architect-project-adoption/SKILL.md) helps reconstruct a codebase or start a new design. Follow the [resumption exercise](../plugins/architect/skills/architect-project-adoption/references/resume.md) or [portable project guidance](../plugins/architect/skills/architect-project-adoption/references/portable.md) only for those tasks.
- architect-context: selective reading, task startup, delta, scoped updates and offline fallback.
- architect-software-design: requirements, architecture, data models, interfaces, alternatives, decisions and vertical increments.
- architect-coordination: work division, stable responsibilities, assignment, check-in, delivery, dependencies, succession.
- architect-naming: canonical terminology, identifiers and language conventions.
- architect-communication: fixed project-facing schemas for Design, Decision, Assignment, Delivery, Handoff, Status, Defect, Knowledge; short lookups/mutations stay short.
- architect-knowledge: maintain linked records, provenance, decisions and chronology without duplication.
- architect-engineering-delivery: functional-first implementation guidance, actual verification, prompt integration and truthful outcome reporting through external tools.
- architect-ui-ux: context-specific UI component selection, usage scenarios, reusable patterns, studies, prototype revisions and implementation evidence.

The default project-facing language is English (as used in Workbench); direct conversation uses the user's language. A project may specify a different language and naming conventions. Skills activate by task/explicit invocation and load only relevant references. They cannot guarantee perfect model compliance on every response: typed writes use narrow schemas for data integrity; do not enforce prose format by blocking work. No hook that executes or publishes source code.

### A project to try

The [room booking example](../examples/project-adoption/run.mjs) builds an isolated Architect project from a single-process reference implementation. Run it from a checkout with Node and a built or installed Architect Core. Use an explicit output directory outside the repository. No existing workspace, MCP configuration or network service is required.

```sh
node --test examples/project-adoption/booking.test.mjs
node examples/project-adoption/run.mjs "<path-to-architect-core>" "<output-directory>"
```

Open the printed `room-booking.sqlite` with **Import project** in a compatible workspace. Start with the open Work Item. Explain why a successful retry can describe a room that is currently available. Follow the decision, the observation and the section diagram. The example verifies the source link before export and reopens the package without a repository root. The generated `source` directory holds the single file for a separate attachment exercise.

Each run uses a fresh directory. The working and reimported SQLite databases remain there for inspection. Only the printed package is intended for import. The example uses synthetic actors and one in-memory owner. A restart loses the receipts. Use that limitation to design recovery.

## Try a lookup on both transports

With Node and an installed or built Core and MCP bridge, run `node scripts/plugin-usage.mjs "<binary-directory>" "<existing-scratch-directory>"`. The exercise creates and discards an isolated project and two independent stdio descriptors. It compares a title search followed by a metadata read with a direct summary read when the ID and revision are known. Both paths must return the same summary. Counts include MCP calls and UTF-8 result text for the lookup only. The exercise also checks Unicode continuation, denied writes, stale revisions and recovery. The remote descriptor runs locally. Check the registered app separately.

On a connected client, use a visible Work ID with `context_for_task`. Reuse the returned packet revision with the same query and budget, then verify the unchanged receipt or apply the returned changes. Check one named field directly. For Lab, compare a synthetic screen at matching dimensions and theme. Use each connection’s own capture ID. Check the returned image and actual tool schema before comparing results. See [context](../plugins/architect/skills/architect-context/SKILL.md) and [Lab](../plugins/architect/skills/architect-ui-ux/SKILL.md) for the routes and their limits.

## Required distributions

| | Local | Remote |
|---|---|---|
| Plugin ID | architect-local | architect-remote |
| Transport | stdio bridge, private local hop | authenticated Streamable HTTP / supported secure tunnel |
| Host | Codex on Windows | ChatGPT with custom remote MCP access |
| Data | same local Architect core | same local Architect core |
| Skills | shared version | shared version |

Local installation is independent of remote availability. Remote is a required implementation target, not a discarded optional feature; actual activation depends on the client/account and a real registered connection. User enables remote access explicitly. No public unauthenticated endpoint, private source mirror or new database. Per-project scoped read/write, model-visible data only, credentials outside manifests/repository. Distinct connections and revocation; no assumption that local client success proves remote success. Registered ChatGPT mapping must be created for Architect, not copied from Workbench; alternative supported remote HTTPS configuration uses actual endpoint/auth. No fake URL, registration or credential.

## Delivery

Skills source is present now, with a portable skills-only manifest and a packaging helper for both variants. C1: use skills during Architect development. C2: implement shared MCP tools, local bridge and early remote endpoint/connection attempt in parallel; exercise real reads/writes against the same core, including task context, chat handoff and a single-cell update as features arrive. C5: both packages distributable, independently tested against supported clients; explicitly report a platform/account limitation without blocking the other package or app. A local fixture is not a remote test.

Test representative prompts for activation and format (design, assignment, partial delivery, successor, narrow retrieval, unavailable MCP, ordinary unrelated question) and refine the skills. Check that generated packages include identical skill contents and distinct connection configs. This is normal feature verification, not a qualification checkpoint. The package helper requires actual connection inputs; do not publish generated private configuration.

References: [OpenAI skills](https://developers.openai.com/plugins/build/skills), [packaging](https://developers.openai.com/plugins/build/plugins), [desktop-only](https://developers.openai.com/plugins/deploy/desktop-only).

Local package generation requires `--config` pointing to the exact configuration file displayed by Architect in AI context. The bridge never searches AppData or guesses a connection file. Store generated packages in the configured Plugins directory (or another explicitly selected output). After changing the MCP directory, regenerate or update the client configuration and re-enable the grant.

Cloud setup distribution uses a separate, explicitly requested archive; the binder validates the actual registered connection ID format and generates the portable `extensions.com.openai.apps` mapping. The canonical skills are shared with Local. Account/workspace upload availability and actual MCP authorization must be verified separately. Do not upload a setup archive as though it were a ready connected plugin.

## Authored Architecture write scope

Architecture sharing is read-only unless the user independently enables entity/relationship writes in a local, remote or conversation grant. Eight mutation tools use stable UUIDs and exact revision checks. Project selection and permission changes do not require a client or tunnel restart.

### Rediscover the Lab contract

After updating the installed program, launch that build and reconnect the existing stdio client to its installed bridge. Request `tools/list` again. In ChatGPT web, open app settings, select the existing Architect app details and refresh its tools. Open a conversation with the refreshed catalogue. See [OpenAI’s custom MCP guide](https://developers.openai.com/api/docs/guides/custom-mcp-server). Keep the same tunnel and grants. Updating a plugin skill alone cannot replace a cached tool definition.

Read `project_overview` with its ordinary budget. Compare `lab.version` with `lab.bridgeContract`, and `lab.schemaSha256` with the SHA-256 of compact JSON of the returned `ui_source_preview.inputSchema` in server order. A missing contract on an ordinary response indicates an older build. A new bridge reports `legacy-host` for an earlier desktop. Check `application.version`, `build`, `commit` (null when unavailable) and `analyzer` before comparing installations. An enabled Lab also returns the contract through `ui_list`. Disabled scopes report `lab-disabled` or `architecture-disabled` and denied calls return `ACCESS_DENIED`. Transport errors and a source status of `failed` describe separate connection and compilation failures.

Check that the client itself lists `parameters`, `steps` and `element`. Run a known fixture with all three. Verify the state, step receipts, inspected element and PNG from `ui_screenshot`. A successful capture with omitted receipts does not confirm the requested interaction. If the bridge lists fields that a client drops or rejects, refresh its catalogue before retrying.

## Managed OpenAI secure tunnel (Windows)

AI Context → Remote connection → Tunnel manager accepts the installed tunnel-client.exe, existing tunnel ID and runtime API key. Architect writes the generated profile in the configured MCP directory and encrypts the transport settings with Windows DPAPI. Project permission profiles are independently encrypted in mcp-project-grants.enc. Save the transport settings once, and start or enable automatic startup; the bridge can be connected with no active project permission. Explicitly authorize each project's scope from the selected project. Switching, disabling or re-enabling project permission does not restart the tunnel. Stop tunnel stops the managed process and turns off automatic startup, without changing project permissions. Closing Architect stops its managed process tree; permissions are restored only for the selected project on launch. Workspace/storage changes revoke permissions; replacing a tunnel identity revokes remote project grants. Unexpected exits retry with bounded exponential delay when enabled. Running is process status, not proof of cloud connectivity. Verify a real MCP request; no keys are returned.

## UI/UX Lab

The existing local and remote MCP expose eight scoped native visual Lab tools. Enable the synthetic-data-only Lab on the selected project's general grant; existing project permissions persist across compatible upgrades. Refresh the connected client tool catalogue when tool definitions change. Architecture write sharing is independently required to attach a capture to a Prototype. No second tunnel or app is needed. The selected project's saved permission profile preserves the explicitly authorized Lab setting. See [UI/UX Lab](UI-UX-LAB.md).

## Stable connection and selected project

Configure each transport once: the local stdio path and remote tunnel command remain fixed. Authorize each project independently (read/write and optional domains); Architect stores the permission profiles encrypted in the configured MCP directory and activates only the selected project's profile. A new project is private until explicitly authorized. Selecting a different project immediately closes the previous general scope before activating the next; revocation removes the current project's profile without stopping the transport. The bridge can initialize with no grant; requests fail until access is authorized. It reloads the exact active scope for each request and requires project_overview to refresh a changed project context. Local and remote grants remain independent; explicitly bound worker grants retain their separate conversation scope. Completing a handoff closes and removes the worker grants for the retired conversation. The successor requires its own grant. An open grant form clears its selection when the selected conversation is retired. Replaying a handoff leaves successor and unrelated worker grants active. A workspace/storage change or replacement remote transport identity revokes affected grants.
