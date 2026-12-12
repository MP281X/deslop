---
name: worker
description: 'Worker, MacBook, builds, previews, Simulator, Deploy, Scope and maintenance. Dual: GitLab, DOS/Jira, work mail and calendar, Datapizza VPN and AWS. Not routine repo commands.'
---

# Worker

| Name          | Address                                   | Role                                                                                    |
| ------------- | ----------------------------------------- | --------------------------------------------------------------------------------------- |
| `worker`      | `100.109.254.43`, public `109.238.11.220` | Debian host (Ryzen 7 9700X, 64 GB): production `*.mp281x.xyz`, agents, previews, checks |
| `macbook-pro` | `100.115.207.60`                          | iOS Simulator on demand (no Deploy)                                                     |
| `iphone-duo`  | `100.69.97.49`                            | Main control plane: T3 on the inner screen (upright and rotated)                        |

- **Host:** before host-specific commands, confirm the execution machine with `hostname -s`. Check existing sessions and keep-awake processes before starting another.
- **Access & tools:** tailnet short names (`<name>.tailnet-8c4c.ts.net` has HTTPS). SSH as `mp281x@worker`, `matteopaludgnach@macbook-pro`. `worker` has `vp`, `vpx`, `gh`, `glab`, and T3’s Gateway connection.
- **Git refs:** T3 checkpoints live under `refs/t3/`; search history with `--branches --remotes`.
- **Project commands:** run checks, builds, tests, and servers through project scripts (`package.json`, `vite.config.ts`, T3 project scripts) or `vp` (e.g. `vp run check`), not direct global binaries like `effect-tsgo`, `fallow`, `tsc`, or `oxlint`.
- **Scratch servers & builds:** scratch ports are `20000–29999` (`5101–5109` are production). Keep scratch data separate from production. Scratch Simulator builds on the Mac set bundle id `xyz.mp281x.scratch.<app>` (extensions `<id>.<suffix>`) and re-sign with `codesign -f -s -` (extensions first, then app) to drop restricted entitlements.

| Reference                                | For                                                         |
| ---------------------------------------- | ----------------------------------------------------------- |
| [Dual](references/dual.md)               | Dual work, DOS tickets, mail, calendar, VPN, AWS and traces |
| [Maintenance](references/maintenance.md) | `worker` state, updates, reconcile, checks, agent symlinks  |
| [Provisioning](references/provision.md)  | Bare-metal Debian setup, keyring systemd, AWS CLI config    |

## Previews and diagnostics

- Start a preview from the worktree root via the project's `preview` script (`t3_project_read`): Deslop serves `APP=<app>` on a scratch port and prints its local URL (`stop` ends it); use Deploy's `create_exposure` for a tailnet URL when the Simulator or user needs it (never open a Funnel/public route).
- **Gateway MCPs:** runtime state via Deploy's `list_apps` / `read_resource_history`. Errors, traces and latency via Scope's `list_operations` → `search_traces` → `show_trace` / `measure_latency`.
