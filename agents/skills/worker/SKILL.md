---
name: worker
description: 'PR/MR stacks, CI, releases, Worker, MacBook, previews and maintenance. Dual accounts, Jira, work mail, calendar, VPN and AWS.'
---

# Worker

## Delivery

Start with one draft. Split broad changes by review topic, usually two or three layers, at most five unless asked. Keep related edits, tests and lint rules together. Fix the owning layer and restack above it. Pushing reordered heads against old targets can close PRs and delete branches.

Use T3’s `pull_request_*` and CI tools first. Use host APIs for missing capabilities. CLI alternatives below require permission and local version support. Push only your branches, with `--force-with-lease=refs/heads/BRANCH:EXPECTED_SHA` on each rewritten head. Open drafts bottom first, each targeting its parent.

| Operation      | GitHub                                                       | GitLab (experimental stacks)                                                             |
| -------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Start or adopt | `gh stack init bottom … top` for branches                    | [`glab stack infer --all --name NAME main..HEAD`][infer]                                 |
| Existing stack | `gh stack checkout NUMBER`                                   | `glab stack switch NAME`, then `glab stack move`                                         |
| Restack        | `gh stack rebase` or rebase children in order                | `glab stack amend`, then `glab stack sync --skip-push --update-base`                     |
| Publish        | Register existing PRs via [stacks] or `gh stack link 12 13`  | Push with Git, then open missing draft MRs in T3                                         |
| Attach         | [`gh pr edit N --attach ./proof.mp4`][gh-edit]               | [`glab mr update N --attach ./proof.mp4`][gl-edit] (experimental)                        |
| Rendered body  | [`GET /repos/{owner}/{repo}/pulls/N`][gh-body] → `body_html` | [`GET /projects/:id/merge_requests/:iid?render_html=true`][gl-body] → `description_html` |

- **GitHub.** Use `Accept: application/vnd.github.html+json` for rendered bodies. Under `/repos/{owner}/{repo}`, check `GET /stacks?pull_request=N` before creating a stack with `POST /stacks` and ordered PR numbers, e.g. `{"pull_requests":[12,13]}`.
- **GitLab.** Check `glab stack list` first. Infer appends to the selected stack regardless of checkout. Start the range at the current local default branch. [Sync][sync] adds the remote prefix and may remove merged local branches. Keep `--skip-push` to avoid implicit leases and automatic MR creation.
- **After every change.** Verify the host’s open layers bottom to top, head SHAs, targets through the default branch and whole-stack merge path. Check T3’s stack option on the GitHub tip or inspect GitLab’s actual MR chain. Flag any limit preventing a single merge. Never test by merging.
- Put proof on the affected PR/MR. Match performance measurements on identical inputs, diagram architecture, show accepted and rejected lint examples and give observable backend outputs. For UI follow [visuals](../visuals/SKILL.md#evidence). Verify hosted rendering and playback after updating the body.
- Before marking ready, refresh the default branch and verify jobs and reviews on the exact heads. Restack and recheck the tip after a partial merge. Diagnose releases from the default-branch run. After merging, do the authorized follow-up from the repo’s `.github/releasing.md` in the T3 Code browser.

[stacks]: https://docs.github.com/en/rest/pulls/stacks
[infer]: https://docs.gitlab.com/cli/stack/infer/
[sync]: https://docs.gitlab.com/cli/stack/sync/
[gh-edit]: https://cli.github.com/manual/gh_pr_edit
[gl-edit]: https://docs.gitlab.com/cli/mr/update/
[gh-body]: https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request
[gl-body]: https://docs.gitlab.com/api/merge_requests/#get-single-merge-request

## Hosts

Tailnet HTTPS: `<host>.tailnet-8c4c.ts.net`. Reuse existing sessions and keep-awake processes.

- `mp281x@worker`: production and previews. Search Git history with `--branches --remotes` to skip T3 checkpoints.
- `matteopaludgnach@macbook-pro`: Duo Simulator. Scratch builds use `xyz.mp281x.scratch.<app>` and matching extension IDs. Re-sign with `codesign -f -s -`, extensions first, to drop restricted entitlements.
- Project `preview` and `stop` scripts use isolated data and ports 20000–29999. Deslop needs `APP=<app>` at the worktree root. Expose phone previews only on the tailnet.

[Dual](references/dual.md) for personal access, previews and traces. [Maintenance](references/maintenance.md) for provisioning, updates, cleanup, health checks and agent links.
