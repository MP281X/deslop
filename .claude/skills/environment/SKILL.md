---
name: environment
description: Load before a command on `worker` or the Mac, starting a preview, opening a device, reading a trace or runtime error, deploying, a sign-in, reading an outside repo/docs, opening or writing a PR, maintenance, or any Dual task.
---

# Environment

| Name          | Address                                   | Role                                                                                    |
| ------------- | ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `worker`      | `100.109.254.43`, public `109.238.11.220` | Debian host (Ryzen 7 9700X, 64 GB): production `*.mp281x.xyz`, agents, previews, checks |
| `macbook-pro` | `100.115.207.60`                          | iOS Simulator on demand; T3, Xcode, and Vite+ only (no Deploy)                          |
| `iphone-duo`  | `100.69.97.49`                            | Main control plane: T3 on the inner screen (upright and rotated)                        |

- **Access & tools:** tailnet short names (`<name>.tailnet-8c4c.ts.net` has HTTPS). SSH as `mp281x@worker`, `matteopaludgnach@macbook-pro`. `worker` has `vp`, `vpx`, `gh`, `glab`, and the MCP gateway signed in.
- **Git refs:** T3 checkpoints live under `refs/t3/`; search history with `--branches --remotes`.
- **Project commands:** run checks, builds, tests, and servers through project scripts (`package.json`, `vite.config.ts`, T3 project scripts) or `vp` (e.g. `vp run check`), not direct global binaries like `effect-tsgo`, `fallow`, `tsc`, or `oxlint`.
- **Scratch servers & builds:** scratch ports are `20000–29999` (`5101–5109` are production). Auxiliary services run as temporary containers. Scratch Simulator builds on the Mac set bundle id `xyz.mp281x.scratch.<app>` (extensions `<id>.<suffix>`), disable `EXUpdatesEnabled` in `Expo.plist`, and re-sign with `codesign -f -s -` (extensions first, then app) to drop restricted entitlements.
- **Outside source:** read-only clones go in `/tmp/repos/<name>` (`git pull --ff-only`, else `git clone --depth 1`); prefer `llms.txt` or Markdown over HTML docs.

| Reference                                    | For                                                                  |
| -------------------------------------------- | -------------------------------------------------------------------- |
| [Dual](references/dual.md)                   | Accounts, AWS, Jira, Google, VPN, preview, tracing                   |
| [Maintenance](references/maintenance.md)     | `worker`/Mac state, updates, reconcile, checks, `vp run agent-links` |
| [Provisioning](references/provision.md)      | Bare-metal Debian/Mac setup, keyring systemd, AWS CLI config         |
| [Pull requests](references/pull-requests.md) | Drafts, stacks, GitHub/GitLab stack commands, PR bodies              |

## Previews and diagnostics

- Start a preview from the worktree root via the project's `preview` script (`t3_project_read`): Deslop serves `APP=<app>` on a scratch port and prints its local URL (`stop` ends it); use Deploy's `create_exposure` for a tailnet URL when the Simulator or user needs it (never open a Funnel/public route). Dual: [prod-like preview](references/dual.md#preview).
- **Runtime state:** Deploy's `list_apps` / `read_resource_history`. **Errors, traces, latency:** Scope's `list_operations` → `search_traces` → `read_trace` / `measure_latency`.
