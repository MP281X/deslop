---
name: worker
description: 'Delivery, PR/MR tracking, stacks, cleanup, CI, releases, Worker, MacBook, previews and maintenance. Dual accounts, Jira, work mail, calendar, VPN and AWS.'
---

# Worker

## Delivery

Reuse one Exec worktree and branch per deliverable. Default to one draft PR; split into a native stack (at most three layers) in the same worktree only when reviewers genuinely benefit. Restack layers locally with `git rebase --update-refs` and push only your branches (`--force-with-lease=refs/heads/BRANCH:EXPECTED_SHA` on rewrites).

- **T3-native first.** Use T3 `pull_request_create` (`stack: true` default for stacks), `pull_request_update`, `pull_request_merge` (`stack: true` for stacks), `pull_request_list`, `ci_logs`, `ci_rerun`, `watch_pull_request` and `unwatch_pull_request`. Drop to `gh` / `glab` CLI only for missing capabilities: `--attach FILE` media uploads and default-branch release workflow runs.
- **Publish & track.** Let pre-commit run local checks once. Link any externally created or adopted PR/MR (including every stack layer) with `link_pull_request(s)`. Watch pending checks once heads are current; always `unwatch_pull_request` before handback.
- **Replace.** Before closing a superseded draft, record the replacement URL and superseded tip on it, preserve unique work/feedback, stop obsolete watches and clear stale links.
- **PR body.** Use the repo’s `.github/pull_request_template.md`: observable results, irrefutable proof and real risks only — zero file inventories, check-command logs or CI recaps. Lead with the shortest decisive proof: hosted After | Before MP4 on its own line, `| After | Before |` images, Mermaid architecture diagrams, accepted/rejected lint pairs, matched performance numbers or observable backend outputs. Follow [visuals](../visuals/SKILL.md#evidence) for UI proof.
- **Ready & merge.** Keep PRs in draft until owner approval or fully verified proof. On user pushback on an open PR, immediately flip back to draft and prefix `WIP:`. On `merge` or `deploy`, enforce the Merge Gate on the exact HEAD SHA (proof covers diff, live CI green with no `auto: true` race, zero blockers, rebased on base, never `--admin`), merge via T3 `pull_request_merge`, run authorized post-merge follow-up from `.github/releasing.md` in the T3 browser, and settle.
- **Align.** On `align`, compare the thread/PR against the live default branch. If already merged, superseded or obsolete **and** the worktree has no uncommitted edits or unmerged unique commits, remove disposable scratch, close any obsolete draft with its replacement link and settle; if uncommitted or unmerged work remains, preserve it and report what is still open.

## Screenshots and video

Publish only inspected, sanitized files to the intended PR/MR. Use T3 where supported; otherwise upload with local CLI `--attach FILE` (repeat per file):

- GitHub: `gh pr edit N --attach ./after.png --attach ./proof.mp4`, then verify rendered HTML via `GET /repos/{owner}/{repo}/pulls/N` (`Accept: application/vnd.github.html+json`).
- GitLab: `glab mr update N --attach ./after.png --attach ./proof.mp4`, then verify rendered HTML via `GET /projects/:id/merge_requests/:iid?render_html=true`.

After partial failure, reread the body and retry only missing files. Keep hosted URLs when editing the template and never leave local paths. Reopen the rendered PR/MR to confirm every image renders and every video plays through the outcome.

## Cleanup

Release your own temporary files, previews, containers and processes as soon as their last consumer finishes while keeping published proof intact. Leave settled worktrees clean (`git reset --hard && git clean -fd`) and keep caches inside gitignored directories so T3’s `runOnSettle` and 2-day `storageCleanup` reclaim them automatically. Never settle an active user thread just to clean it. Use [Maintenance](references/maintenance.md) only when the user asks for a manual host pass.

## Hosts

Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`. Reuse existing sessions and keep-awake processes.

- `mp281x@worker`: production and previews. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Scratch builds use `xyz.mp281x.scratch.<app>` and matching extension IDs; re-sign with `codesign -f -s -` (extensions first) to drop restricted entitlements.
- Project `preview`, `stop` and `settle` scripts isolate data and ports 20000–29999 locally (`127.0.0.1`). Deslop needs `APP=<app>` at the worktree root. Expose phone previews externally on demand via the `deploy` MCP (tailnet only).

[Dual](references/dual.md) for Dual accounts, Jira, previews and traces. [Maintenance](references/maintenance.md) for manual host maintenance, agent links and machine provisioning.
