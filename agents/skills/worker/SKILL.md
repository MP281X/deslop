---
name: worker
description: 'Delivery, PR/MR tracking, stacks, cleanup, CI, releases, Worker, MacBook, previews and maintenance. Dual accounts, Jira, work mail, calendar, VPN and AWS.'
---

# Worker

## Delivery

Reuse the branch and draft. Split a large feature only for a clear reviewer benefit. Keep [native stacks](references/stacks.md) small, at most three layers. Shared files and frequent restacking favour one draft.

- **Publish.** Let pre-commit run local checks once. Retry after fixes. Use T3’s PR and CI tools first. Use host APIs for missing capabilities. Push only your branches, with `--force-with-lease=refs/heads/BRANCH:EXPECTED_SHA` for rewrites. Use the repo template for observable results, evidence and material risks only.
- **Track.** T3’s `pull_request_create` links automatically. Immediately link adopted, externally created or updated PRs, including every stack layer. Verify the main thread’s `list_thread_pull_requests` against the host. Watch pending checks or reviews once the heads are current. Stop watching before handback.
- **Replace.** Close your superseded drafts once the linked replacement covers their work and no open delivery depends on them. Record the replacement URL and superseded tip on the old draft before closing. Preserve unique work, evidence and review feedback. Stop obsolete watches, clear stale links for those drafts and verify the host and T3 agree. Unlinking alone leaves drafts open.
- Keep the body to an outcome table, one video per changed journey and one line for checks. Lead the affected PR/MR with the shortest proof of each distinct outcome. A green check alone proves only that the check passed. Match performance measurements on identical inputs, diagram architecture, show accepted and rejected lint examples and give observable backend outputs. For UI follow [visuals](../visuals/SKILL.md#evidence). For uploads see [Screenshots and video](#screenshots-and-video).
- Keep drafts until owner approval or complete verified proof that the change is bug free. Before marking ready, refresh the default branch and verify jobs and reviews on the exact heads. Restack and recheck the tip after a partial merge. Diagnose releases from the default-branch run. After merging, do the authorized follow-up from the repo’s `.github/releasing.md` in the T3 Code browser.

## Screenshots and video

Use inspected, sanitized files on the intended review only. Use T3 where supported. With permission and local CLI support, repeat `--attach FILE` for each still or clip.

- GitHub [upload](https://cli.github.com/manual/gh_pr_edit) with `gh pr edit N --attach ./after.png --attach ./proof.mp4`. Read `body_html` from `GET /repos/{owner}/{repo}/pulls/N` with `Accept: application/vnd.github.html+json`.
- GitLab [upload](https://docs.gitlab.com/cli/mr/update/) with `glab mr update N --attach ./after.png --attach ./proof.mp4` (experimental). Read `description_html` from `GET /projects/:id/merge_requests/:iid?render_html=true`.

After partial failure, reread the body and retry only missing files. Keep hosted URLs when arranging the template. Never leave local paths. Reopen the rendered review, check every image against its build and play each hosted video through the outcome.

## Cleanup

Release your own temporary files, previews, processes and scratch resources as soon as their last consumer finishes. Keep published proof usable. Give the lead the integrated result before releasing an isolated checkout. Leave active checkouts and unique work intact. For obsolete branches and worktrees use the [maintenance safeguards](references/maintenance.md#reconcile). Nightly maintenance catches leftovers. Never settle a user thread just to make it eligible.

## Hosts

Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`. Reuse existing sessions and keep-awake processes.

- `mp281x@worker`: production and previews. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Scratch builds use `xyz.mp281x.scratch.<app>` and matching extension IDs. Re-sign with `codesign -f -s -`, extensions first, to drop restricted entitlements.
- Project `preview` and `stop` scripts use isolated data and ports 20000–29999. Deslop needs `APP=<app>` at the worktree root. Expose phone previews only on the tailnet.

[Dual](references/dual.md) for personal access, previews and traces. [Provisioning](references/provisioning.md) for machine setup. [Maintenance](references/maintenance.md) for updates, cleanup, health checks and agent links.
