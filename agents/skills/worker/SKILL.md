---
name: worker
description: 'Delivery, PR/MR tracking, stacks, cleanup, CI, releases, Worker, MacBook, previews and maintenance. Dual accounts, Jira, work mail, calendar, VPN and AWS.'
---

# Worker

## Delivery

One worktree and branch per deliverable, one draft PR by default. Split into a native stack (at most three layers, same worktree) only when reviewers benefit. Restack with `git rebase --update-refs` and push only your branches, with `--force-with-lease=refs/heads/BRANCH:SHA` on rewrites.

- **Tools.** `gh` / `glab` only where T3 has no tool, such as media uploads and workflow runs.
- **PR body.** Follow `.github/pull_request_template.md`.
- **Draft.** On pushback, return to draft and prefix the title with `WIP:`.
- **Shared changes.** When the diff touches a part several apps use, launch every app that uses it from cold, on each platform it has, on the final code.
- **Merge gate.** Proof covers the diff, shared changes included; CI is green on the exact HEAD; zero blockers; never `--admin` or auto-merge. Rebase only on a conflict or when the base has since changed the same files or a shared package this PR changes or uses; otherwise merge as it is, however far behind. The planning thread never rebases another thread's branch: it sends `align` to that thread and continues when it reports back. Mark it ready for review, then merge with `pull_request_merge` (`stack: true` for stacks).
- **After merge.** As the one exception to staying in the assigned checkout, move the acting thread's checkout, and the repo root if different, to the latest tip of the remote's default branch, detaching where needed. Skip any with uncommitted changes or commits missing from both that branch and the merged PRs, then stop.
- **Align.** Fetch the default branch and handle every open PR linked to the thread, never unlinking one. A PR this thread owns: close it with the reason if its change landed or is superseded, otherwise rebase, rerun checks, push and give a one-line verdict. Relay `align` to the thread that owns any other and leave the rest untouched.
- **Replace.** Before closing a superseded draft, link its replacement and keep unique work and feedback.

## Screenshots and video

Publish only inspected, sanitized files: `gh pr edit N --attach FILE` or `glab mr update N --attach FILE`, once per file. Keep the hosted URLs, never leave local paths, and reload the PR to check each image renders and each video plays.

## Cleanup

Stop your own previews, containers and processes when their last consumer finishes. Host-wide cleanup and settling threads belong to [Maintenance](references/maintenance.md), on request or nightly.

## Hosts

Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`. Reuse existing sessions and keep-awake processes.

- `mp281x@worker`: production and previews. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Deslop's `.github/releasing.md` has its Simulator builds, for screens and for shares.
- Project `preview`, `stop` and `settle` scripts isolate data and ports 20000–29999 locally (`127.0.0.1`). Deslop needs `APP=<app>` at the worktree root. Open a preview on the phone on demand, tailnet only, with `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`, and close it with `tailscale serve --https=<port> off`.

[Pools](references/pools.md) for checking the quota and choosing a provider before starting any agent. [Dual](references/dual.md) for Dual accounts, Jira, previews and traces. [Maintenance](references/maintenance.md) for the host and agent links. [Setup](references/setup.md) only to rebuild the machine. [Settled](references/settled.md) before changing these rules.
