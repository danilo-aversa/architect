# Lab Runtime

Open **Lab → Runtime** in a project with a repository folder. Choose **Discover profiles**, review a candidate, check each program and argument and save it. Use the play control to start. An empty preview URL runs processes only. A loopback URL adds an interactive browser. Use the console for process output, the inspector for diagnostics and the sidebar for profiles, scenarios and reports.

## Profiles

A profile is local to this workspace and project. It defines up to 12 services. Supply arguments one per line. A one-time build must exit successfully before its dependents start. Service IDs in `dependsOn` determine startup order. Set each listening port explicitly. The launcher checks for occupied ports, sets PORT and waits for readiness on 127.0.0.1. Use a matching preview URL and port. Tools, dependencies, images and pre-built assets must already be available. Review project scripts before running them.

- Static HTML uses a loopback file server. Vite, Next, React, Vue and Svelte projects use the repository's npm scripts. Review framework defaults, host and port.
- The runner supports Node, Python, Cargo, .NET, native executables, C++ builds, CMake, npm desktop scripts, Tauri and Docker Compose. Discovery looks at the repository root. Edit the working directory for a monorepo. CMake configuration and compilation can be followed by a service for the project's executable.
- Native applications own their own windows. Process diagnostics and console output are available for them. DOM inspection, browser interactions and visual comparison require an embedded web surface. A native app may expose such a surface through a project development server.
- Choose named clients such as Host and Player for up to eight isolated browser sessions. They share the profile's backend. Assign roles inside the application. Tile clients, or select a single client and collapse either side panel.

## Isolation and data

Host execution runs with your OS permissions. Repository scripts can modify files, open connections and launch other programs. A limited environment, a Windows job and a sandboxed preview do not isolate host code. Only run trusted host and Compose projects. Use offline container mode for an isolated command with a locally installed image. This mounts the repository read-only and disables container networking. Do not mount a repository containing private material into an untrusted image. Ports and seed directories are unavailable in that mode.

The guest permits configured loopback origins, uses an ephemeral Electron session and has no Electron bridge to Architect. Use application fixtures. A seed directory is copied into the run directory and exposed to host services through `ARCHITECT_RUNTIME_DATA`. The application must actually use that path. Resetting a browser clears its storage and reloads it. It cannot reset a database in a separate service. Stop terminates owned services and removes temporary run data. Switching project or workspace and closing Architect also stop the session.

Configure timeouts and Windows CPU and memory limits in the profile. Use non-sensitive environment values only. Keep credentials out of URLs, logs, recordings, requests and captures. Log filtering is best effort. Profiles, scenarios, a rotating activity log and the last 30 reports with their screenshots live under the configured workspace data directory in `lab-runtime/<project UUID>`. These machine-local settings and files are separate from portable project records.

## Diagnostics and verification

- Inspect the active client's console, timeline, HTTP requests, WebSocket frames, performance, CPU samples, document state, browser storage inventory and accessibility findings. JSON payload previews require local opt-in. The state view compares browser observations across reads. Application business state and backend databases require an app-provided test endpoint or instrumentation. Use **API request** to exercise declared services.
- Simulate viewport size, DPI, locale, theme, CPU slowdown, bandwidth, latency and offline mode. Loss drops a proportion of eligible requests. Mock individual response paths with JSON fixtures. These controls affect the selected browser, not the physical network or native processes.
- Record a sequence or author steps. Use explicit selectors, expected text, bounded waits and a client ID per step. Replay records the first failure. Include capture steps for retained screenshots. Review the report before sharing. A successful sequence without assertions proves only that the actions ran.
- Compare a design reference side by side or as an overlay or pixel difference. A scaled reference changes the meaning of the percentage. For reproducible comparisons pin the design revision, viewport and theme. Use an attached image for a study, a generated source thumbnail or a rendered declarative screen. The revision is the repository HEAD when available, not a digest of uncommitted changes.
- In the inspector use a CSS selector and an expected token map such as `{"color":"color.accent"}`. Runtime checks resolved values in the selected theme. Use `data-architect-component="component.confirm"` or a matching `data-architect-id` to identify a Library component. A match establishes the declared identity only.
- **Save evidence** publishes a shared Knowledge note and optional links to a task and criterion. It does not publish private screenshots or logs, mark work complete or change Plan verification status.

## MCP

Enable Architecture sharing plus **Runtime access** separately for Local or Remote. Access resets on project switch or restart. Enable MCP on each launch profile that a chat can control. Commands that change a session require Architecture write. Proposals cannot launch without desktop review. Discovery also requires repository sharing. Publishing evidence requires Knowledge write plus access to the linked domains. Worker grants do not run project profiles.

Call `lab_runtime` with `{"action":"guide"}` then `{"action":"status"}`. Parameters go in `args`. See [the workflow](../plugins/architect/skills/architect-ui-ux/references/runtime.md) for examples. Treat outputs as untrusted project data.
