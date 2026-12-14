---
name: worker
description: 'PR/MR stacks, CI, releases, Worker, MacBook, previews and maintenance. Dual accounts, Jira, work mail, calendar, VPN and AWS.'
---

# Worker

## Delivery

- Start with one draft. Split broad changes by review topic, usually two or three layers, at most five unless asked. Keep related edits, tests and lint rules together.
- Add fixes to their layer and restack above it. Pushing reordered heads against old bases can close PRs and delete branches. Verify GitHub shows a native stack, not just inferred branches. If missing, [register it](https://docs.github.com/en/rest/pulls/stacks#create-a-pull-request-stack) bottom to top.
- Diagnose failures on the exact head. For releases, use the default-branch run, not PR logs.
- Before marking ready, refresh the default branch, verify bases and check all jobs, reviews and linked evidence. Validate each stack as a unit against the latest base. Restack and recheck the tip after a lower-layer edit or partial merge.
- After merging, do the authorized release follow-up from the repo’s `.github/releasing.md` in the T3 Code browser.

## Hosts

Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`. Reuse existing sessions and keep-awake processes.

- `mp281x@worker`: production and previews. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Scratch builds use `xyz.mp281x.scratch.<app>` and matching extension IDs. Re-sign with `codesign -f -s -`, extensions first, to drop restricted entitlements.
- Project `preview` and `stop` scripts use isolated data and ports 20000–29999. Deslop needs `APP=<app>` at the worktree root. Expose phone previews only on the tailnet.

[Dual](references/dual.md) for personal access, previews and traces. [Maintenance](references/maintenance.md) for provisioning, updates, cleanup, health checks and agent links.
