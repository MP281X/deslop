---
name: worker
description: 'Delivery, PR/MR tracking, stacks, cleanup, CI, releases, Worker, MacBook, previews and maintenance. Dual accounts, Jira, work mail, calendar, VPN and AWS.'
---

# Worker

## Delivery

Reuse the branch and draft for this outcome. Open one draft unless a large change has distinct review topics that genuinely help a reviewer. Shared files and frequent restacking favour one. Keep a [native stack](references/stacks.md) as small as possible, at most three layers.

- **Publish.** Let pre-commit run local checks once. Retry after fixes. Use T3’s PR and CI tools first. Use host APIs for missing capabilities. Push only your branches, with `--force-with-lease=refs/heads/BRANCH:EXPECTED_SHA` for rewrites. Use the repo template for observable results, evidence and material risks only.
- **Track.** T3’s `pull_request_create` links automatically. Immediately link adopted, externally created or updated PRs, including every stack layer. Verify the main thread’s `list_thread_pull_requests` against the host. Watch pending checks or reviews once the heads are current. Stop watching before handback.
- **Replace.** Close your superseded drafts once the linked replacement covers their work and no open delivery depends on them. Preserve unique work, evidence and review feedback. Stop obsolete watches, clear stale links for those drafts and verify the host and T3 agree. Unlinking alone leaves drafts open.
- Put proof on the affected PR/MR. Match performance measurements on identical inputs, diagram architecture, show accepted and rejected lint examples and give observable backend outputs. For UI follow [visuals](../visuals/SKILL.md#evidence). Verify hosted rendering and playback after updating the body.
- Keep drafts until owner approval or complete verified proof that the change is bug free. Before marking ready, refresh the default branch and verify jobs and reviews on the exact heads. Restack and recheck the tip after a partial merge. Diagnose releases from the default-branch run. After merging, do the authorized follow-up from the repo’s `.github/releasing.md` in the T3 Code browser.

## Cleanup

Release your own temporary files, previews, processes and scratch resources as soon as their last consumer finishes. Keep published proof usable. Give the lead the integrated result before releasing an isolated checkout. Leave active checkouts and unique work intact. For obsolete branches and worktrees use the [maintenance safeguards](references/maintenance.md#reconcile). Nightly maintenance catches leftovers. Never settle a user thread just to make it eligible.

## Hosts

Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`. Reuse existing sessions and keep-awake processes.

- `mp281x@worker`: production and previews. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Scratch builds use `xyz.mp281x.scratch.<app>` and matching extension IDs. Re-sign with `codesign -f -s -`, extensions first, to drop restricted entitlements.
- Project `preview` and `stop` scripts use isolated data and ports 20000–29999. Deslop needs `APP=<app>` at the worktree root. Expose phone previews only on the tailnet.

[Dual](references/dual.md) for personal access, previews and traces. [Maintenance](references/maintenance.md) for provisioning, updates, cleanup, health checks and agent links.
