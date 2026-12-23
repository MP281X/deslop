---
name: worker
description: 'Delivery, PR/MR tracking, stacks, cleanup, CI, releases, Worker, MacBook, previews and maintenance. Dual accounts, Jira, work mail, calendar, VPN and AWS.'
---

# Worker

## Delivery

One worktree and branch per deliverable, one draft PR by default. Split into a native stack (at most three layers, same worktree) only when reviewers benefit. Restack with `git rebase --update-refs` and push only your branches, with `--force-with-lease=refs/heads/BRANCH:SHA` on rewrites.

- **Tools.** `gh` / `glab` only for media uploads and release workflow runs.
- **PR body.** Follow `.github/pull_request_template.md`.
- **Draft.** Stay in draft until the user says `merge` or approves marking it ready for review. On pushback, return to draft and prefix the title with `WIP:`.
- **Shared changes.** When the diff touches a part several apps use, launch every app that uses it from cold, on each platform it has, and check what changed there; testing the apps already open missed a lost account button (#1119). Do it once, on the final code.
- **Merge gate.** Proof covers the diff, shared changes included; CI is green on the exact HEAD; zero blockers; never `--admin` or auto-merge. Rebase only on a conflict or when the base has since changed the same files or a shared package; otherwise merge as it is, however far behind. Mark it ready for review, then merge with `pull_request_merge` (`stack: true` for stacks).
- **Replace.** Before closing a superseded draft, link its replacement and keep unique work and feedback.

## Screenshots and video

Publish only inspected, sanitized files: `gh pr edit N --attach FILE` or `glab mr update N --attach FILE`, once per file. Keep the hosted URLs, never leave local paths, and reopen the PR to check each image renders and each video plays.

## Cleanup

Stop your own previews, containers and processes when their last consumer finishes. Host-wide cleanup and settling threads belong to [Maintenance](references/maintenance.md), on request or nightly.

## Hosts

Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`. Reuse existing sessions and keep-awake processes.

- `mp281x@worker`: production and previews. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Scratch builds use `xyz.mp281x.scratch.<app>` and matching extension IDs; re-sign with `codesign -f -s -` (extensions first) to drop restricted entitlements.
- Project `preview`, `stop` and `settle` scripts isolate data and ports 20000–29999 locally (`127.0.0.1`). Deslop needs `APP=<app>` at the worktree root. Open a preview on the phone on demand, tailnet only, with `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`, and close it with `tailscale serve --https=<port> off`.

[Pools](references/pools.md) for choosing a provider before heavy work. [Dual](references/dual.md) for Dual accounts, Jira, previews and traces. [Maintenance](references/maintenance.md) for host maintenance, agent links and machine provisioning.
