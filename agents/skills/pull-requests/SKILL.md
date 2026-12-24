---
name: pull-requests
description: 'Load before any work on a pull request: open, split, combine, fix CI, add screenshots, align, merge.'
---

# Pull requests

One worktree, branch and draft PR per deliverable. Split into a native stack (≤3 layers, same worktree) only if it helps reviewers. Use `gh`/`glab` only where T3 lacks a tool (media uploads, workflow runs).

- **Body.** Follow `.github/pull_request_template.md`.
- **Pictures.** Upload only inspected, non-private files once each: `gh pr edit N --attach FILE` or `glab mr update N --attach FILE`. Reload PR to verify images render and videos play.
- **Push** only your branches; force-push with `--force-with-lease=refs/heads/BRANCH:SHA`. Restack via `git rebase --update-refs`. Search history with `--branches --remotes`, which skips T3 checkpoints.
- **Pushback.** Convert to draft and prefix title `WIP:`.
- **Replace.** Before closing a superseded draft, link its replacement and preserve unique work and feedback.

## Merge

A planning thread merges the green PRs of its implementation threads in turn; an implementation thread merges only its own.

1. Proof covers the whole diff. Shared-code changes: cold-start every affected app on final code across all its platforms.
2. CI green on exact HEAD, no open blockers. Never use `--admin` or auto-merge.
3. Rebase only on conflict or when base changed the same files or a shared package this PR changes or uses. Never rebase another thread's branch: send its thread `align` and resume on reply.
4. Mark ready and merge with `pull_request_merge` (`stack: true` for stacks).
5. Update the acting checkout and repo root (if different) to default branch tip, detaching if needed (only exception to staying in your checkout). Skip if uncommitted edits or commits absent from both default branch and merged PRs. Then stop.

## Align

Process every open PR linked to the thread; unlink none. Fetch the default branch. Own PRs: close with reason if landed/superseded, else rebase, rerun checks, push, and give a one-line verdict. Relay `align` to owners of others; leave the rest alone.
