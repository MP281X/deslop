# Native stacks

Keep related edits, tests and lint rules together. Open drafts bottom first, each targeting its parent. Fix the owning layer and restack above it. Pushing reordered heads against old targets can close PRs and delete branches. Use T3 first. CLI alternatives need permission and local version support.

| Operation       | GitHub                                                      | GitLab (experimental stacks)                                         |
| --------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| Start or adopt  | `gh stack init bottom … top` for branches                   | [`glab stack infer --all --name NAME main..HEAD`][infer]             |
| Check out layer | `gh stack checkout PR_URL`                                  | `glab stack switch NAME`, then `glab stack move`                     |
| Restack         | `gh stack rebase` or rebase children in order               | `glab stack amend`, then `glab stack sync --skip-push --update-base` |
| Publish         | Register existing PRs via [stacks] or `gh stack link 12 13` | Push with Git, then open missing draft MRs in T3                     |

- **GitHub.** Use the full PR URL for checkout. A bare number selects a stack number first. Under `/repos/{owner}/{repo}`, check `GET /stacks?pull_request=N` before creating a stack with `POST /stacks` and ordered PR numbers, e.g. `{"pull_requests":[12,13]}`.
- **GitLab.** Check `glab stack list` first. Infer appends to the selected stack regardless of checkout. Use `--all` only when each commit is an intended layer. Otherwise select commits interactively or prepare the intended layers first. Start the range at the current local default branch. [Sync][sync] adds the remote prefix and may remove merged local branches. Keep `--skip-push` to avoid implicit leases and automatic MR creation.
- **After every change.** Verify the host’s open layers bottom to top, head SHAs, targets through the default branch and whole-stack merge path. Check T3’s stack option on the GitHub tip or inspect GitLab’s actual MR chain. Flag any limit preventing a single merge. Never test by merging.

[stacks]: https://docs.github.com/en/rest/pulls/stacks
[infer]: https://docs.gitlab.com/cli/stack/infer/
[sync]: https://docs.gitlab.com/cli/stack/sync/
