---
name: pull-requests
description: 'Load before any work on a pull request: open, split, combine, fix CI, add screenshots, align, merge.'
---

# Pull requests

One worktree, branch and draft PR per deliverable. Split it into a native stack (at most three layers, same worktree) only when that helps reviewers. Use `gh` or `glab` only for what T3 has no tool for, such as media uploads and workflow runs.

- **Body.** Follow `.github/pull_request_template.md`.
- **Pictures.** Upload only inspected files without private data: `gh pr edit N --attach FILE` or `glab mr update N --attach FILE`, once per file. Reload the PR to check that each picture shows and each video plays.
- **Push** only your own branches, a rewrite with `--force-with-lease=refs/heads/BRANCH:SHA`. Restack with `git rebase --update-refs`.
- **Pushback.** Return it to draft and prefix the title with `WIP:`.
- **Replace.** Before closing a superseded draft, link its replacement and keep unique work and feedback.

## Merge

1. The proof covers the whole diff. When it touches a part several apps use, that means each of those apps started cold on the final code, on every platform it has.
2. CI is green on the exact HEAD and no blocker is open. Never use `--admin` or auto-merge.
3. Rebase only on a conflict, or when the base has since changed the same files or a shared package this PR uses. The planning thread sends `align` to the thread that owns the branch and goes on when it reports back.
4. Mark it ready and merge with `pull_request_merge` (`stack: true` for a stack).
5. Move the acting thread's checkout, and the repository root if different, to the latest tip of the default branch, detaching where needed. This is the one exception to staying in your own checkout. Skip one with uncommitted changes, or with commits missing from both that branch and the merged PRs. Then stop.

## Align

Handle every open PR linked to the thread and unlink none. For your own: close it with the reason if its change landed or is superseded, otherwise rebase, rerun the checks, push and give a one-line verdict. Relay `align` to the thread that owns any other and leave the rest alone.
