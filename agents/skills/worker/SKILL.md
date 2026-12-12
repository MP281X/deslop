---
name: worker
description: 'PRs, MRs, stacks, CI and release failures. Worker, MacBook, builds, previews, Simulator, Deploy, Scope and maintenance. Dual: GitLab, DOS/Jira, work mail, calendar, Datapizza VPN and AWS.'
---

# Worker

## PRs and CI

- Open a draft using the repo template. Keep the [visual recap](../visuals/SKILL.md#one-visual-recap) current with the full diff against its base. For UI, include [proof](../visuals/SKILL.md#pr-media).
- The user merges the stack as one. Start with one PR. For broad changes, prefer two or three review topics, not a PR per app or task. Group small or related edits with their tests and lint rules. Never exceed five PRs total unless asked.
- Add fixes to the layer they belong to and restack above it. Pushing reordered heads against old bases can close PRs and delete branches.
- Verify GitHub lists the PRs in order as a native stack. If T3 only infers the stack from branches, [register it](https://docs.github.com/en/rest/pulls/stacks#create-a-pull-request-stack) bottom to top and check again.
- On updates, check the current head and all jobs. Read `ci_logs` before rerunning a failure. For a release, read the run for that default-branch commit, not a PR.
- Inspect the linked proof yourself. Refresh affected evidence after edits. Keep drafts until the proof is clear and accessible.
- Before marking ready, refresh the default branch and check bases, heads, jobs and reviews. For independent stacks, simulate merging their tips together in the intended order. A green check on each alone misses conflicts between them. Recheck after each merge. Unlink closed or merged PRs.

## Hosts

Confirm the machine with `hostname -s` and check for existing sessions and keep-awake processes before starting another. Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`.

- `mp281x@worker`: production, agents and previews. Use project scripts or `vp` for builds and checks. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Scratch builds use `xyz.mp281x.scratch.<app>` and matching extension IDs. Re-sign with `codesign -f -s -`, extensions first, to drop restricted entitlements.
- **Preview:** use the project's T3 `preview` and `stop` scripts (`t3_project_read`), isolated data and ports 20000–29999. Deslop: set `APP=<app>` from the worktree root. For phone access use Deploy’s `create_exposure` on the tailnet, never a public route.
- **Diagnostics:** Deploy for inventory and resource history; Scope for traces, errors and latency.

[Dual](references/dual.md) covers work accounts, tickets, VPN, AWS, previews and traces. [Maintenance](references/maintenance.md) covers provisioning, updates, cleanup, health checks and agent links.
