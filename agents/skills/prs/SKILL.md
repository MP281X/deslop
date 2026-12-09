---
name: prs
description: 'Load before opening, stacking, updating, or reviewing a pull request or merge request.'
---

# Pull requests

- **Unlink** PRs as soon as the host reports them merged or closed.
- **Stacks** split only where a reviewer would otherwise lose the thread, always starting from the default branch (not another stack). Add changes as plain new commits on the owning layer (`glab stack amend` on GitLab) and restack layers above. To re-split a stack, run `gh stack init` on the new order and `gh stack submit` rather than a plain push under an old base (which makes GitHub mark the PR merged and delete its branch).
- **GitHub squash-merge:** the user squash-merges whole stacks in T3, so every adopted stack must be linked on GitHub (`gh stack link <bottom PR> … <top PR>`). Before calling a stack ready, fetch the default branch, verify all heads and checks after any prior merge, and squash independent ready stacks in a detached scratch checkout to catch conflicts early.

GitHub stacks act on the checked-out branch's stack and rebase the next layer when the one below merges:

```bash
gh stack init <bottom> [<next> …]    # start, or adopt existing branches bottom first
gh stack add <branch>                # new layer on top, checked out before its first commit
gh stack down [n]                    # check out a lower layer to commit to it
gh stack rebase [--upstack]          # before a push, or above a changed layer
gh stack submit --auto               # first push: each PR a draft on its parent
gh stack push                        # later rounds
gh stack link <bottom PR> … <top PR> # link branches adopted with init
gh stack unstack; gh stack init <bottom> …; gh stack submit --auto   # re-split layers
```

GitLab stacks act on the worktree's selected stack (`Draft: ` opens a draft; `sync` does not edit existing MRs; start with `glab stack infer`, not `glab stack create`):

```bash
glab stack infer --all --name <stack> origin/<default>..HEAD
git add -A && glab stack save -m 'Draft: <title>'
glab stack sync --skip-push --update-base
glab stack sync
```

Fetch failing check logs with `ci_logs`.

## Bodies

- **Rewrite from the template on every push** (`.github/pull_request_template.md`; GitLab `.gitlab/merge_request_templates/Default.md`) for the current head — omit rounds, rebases, diffs the host already shows, tool names, and unactionable numbers.
- **Above the fold:** any delta from what was approved or irreversible risk first, then the user-facing outcome, then the approved cards image plus built recordings (or a Mermaid diagram / table when there is no card).
- **Collapsed:** place Decisions and Evidence inside `<details>` under clear headings.
- **Verify rendering:** put each uploaded recording URL alone in its paragraph under its caption, update via `pull_request_update`, and read the rendered HTML back:

```bash
gh pr edit <n> --attach './proof.mp4'
gh api repos/<owner>/<repo>/pulls/<n> -H 'Accept: application/vnd.github.html+json' --jq .body_html
glab mr update <n> --description-file - --attach ./proof.mp4 <<'EOF'
<body>
EOF
glab api "projects/:id/merge_requests/<n>?render_html=true" | jq -r .description_html
```
