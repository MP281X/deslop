---
name: environment
description: Load before a command on `worker` or the Mac, starting a preview, opening a device, reading a trace or runtime error, deploying, a sign-in, reading an outside repository or a package's source, opening or writing a pull request, a maintenance pass, or any Dual task.
---

# Environment

| Name          | Address                                   | Role                                                                                                        |
| ------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `worker`      | `100.109.254.43`, public `109.238.11.220` | The Debian machine (Ryzen 7 9700X, 64 GB): production at `*.mp281x.xyz`, agents, previews, fix, check, test |
| `macbook-pro` | `100.115.207.60`                          | The iOS Simulator, on demand; sometimes the control plane; no Deploy                                        |
| `iphone-duo`  | `100.69.97.49`                            | The main control plane: T3 on the inner screen, held upright and sometimes rotated                          |

- **Names.** Tailnet short names; `<name>.tailnet-8c4c.ts.net` has HTTPS certificates. SSH as `mp281x@worker`, `matteopaludgnach@macbook-pro`.
- **Tools.** On `worker`, `vp`, `vpx`, `gh`, `glab` and the MCP gateway are installed and signed in, also over SSH; the Mac has only T3, Xcode and Vite+.
- **Git refs.** T3 checkpoints live under `refs/t3/`; search history with `--branches --remotes`.
- **Project commands.** Run a project's checks, builds, tests and servers through its scripts (its `package.json`, the Vite+ tasks in its `vite.config.ts`, its T3 project scripts) or `vp` itself, such as `vp run check`. Never a global or direct binary such as `effect-tsgo`, `fallow`, `tsc`, `oxlint` or a bare `vp pack`, even one copied from a task's steps: it isn't on `PATH` or skips the project's setup.
- **Scratch servers** take ports 20000–29999; 5101–5109 are production's.
- **Scratch iPhone builds** on the Mac: the app's Simulator build with its bundle id set to `xyz.mp281x.scratch.<app>` (each extension's to `<that id>.<its last part>`) and `EXUpdatesEnabled` off in `Expo.plist`, then `codesign -f -s -` on each extension and then the app, which drops the entitlements: the Simulator refuses an ad hoc build that keeps them ("adhoc signed but contains restricted entitlements").
- **Auxiliary services** a task needs run as temporary containers, not installs.
- **Outside source.** Clone what you need on demand into `/tmp/repos/<name>` (`git pull --ff-only` an existing clone, else `git clone --depth 1`) and read it there, never editing; read a docs site through its `llms.txt` or Markdown pages, not its HTML. Start from Effect for Effect APIs; T3 Code, opencode and executor show how agent apps are built.

| Reference                                    | For                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------- |
| [Dual](references/dual.md)                   | Accounts, AWS, Jira, Google, VPN, preview, tracing                   |
| [Maintenance](references/maintenance.md)     | `worker`'s state and the Mac: setup, agent links, updates, reconcile |
| [Pull requests](references/pull-requests.md) | Drafts, stacks, GitHub and GitLab stack commands, bodies             |

## Previews

Start one only when a capture needs it, from the worktree root, through the project's `preview` script (`t3_project_read`): Deslop's serves `APP=<app>` (default: the first app this branch changes) on a scratch port and prints its local URL, and `stop` ends it; Deploy's `create_exposure` gives that port a tailnet address when the Simulator or he needs it; Dual's [prod-like preview](references/dual.md#preview). Pass the URL it prints to whoever walks it, or to him when he asked to try it. An app's own `preview` script or a background task dies with the turn.

Never open a Funnel or another public route for a preview: it puts the whole port on the internet.

## Tools

| Question                        | Tool                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------- |
| Runtime state                   | Deploy's `list_apps` or `read_resource_history`, about `worker`                         |
| Runtime error, trace or latency | Scope's `list_operations`, then `search_traces`, then `read_trace` or `measure_latency` |
