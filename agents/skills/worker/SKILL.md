---
name: worker
description: 'Worker, MacBook, scratch builds, previews, Simulator, Deploy, Scope and maintenance. Dual: GitLab, DOS/Jira, work mail, calendar, Datapizza VPN and AWS.'
---

# Worker

Confirm the host with `hostname -s` and check for existing sessions and keep-awake processes before starting another. Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`.

- `mp281x@worker`: production, agents and previews. Use project scripts or `vp` for builds and checks. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Scratch builds use `xyz.mp281x.scratch.<app>` and matching extension IDs. Re-sign with `codesign -f -s -`, extensions first, to drop restricted entitlements.
- **Preview:** use the project's T3 `preview` and `stop` scripts (`t3_project_read`), isolated data and ports 20000–29999. Deslop: set `APP=<app>` from the worktree root. For phone access use Deploy’s `create_exposure` on the tailnet, never a public route.
- **Diagnostics:** Deploy for inventory and resource history; Scope for traces, errors and latency.

[Dual](references/dual.md) covers work accounts, tickets, VPN, AWS, previews and traces. [Maintenance](references/maintenance.md) covers provisioning, updates, cleanup, health checks and agent links.
