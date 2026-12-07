# Pull requests

- **Unlink** PRs the host reports merged or closed before ending a turn.
- **Stacks** exist to ease review: split only where a reviewer would otherwise lose the thread; a layer need not merge on its own. Any PR not based on the default branch is a layer made with the commands below, never `gh pr create --base <branch>` or a changed base. A stack starts from the default branch, never from another stack's branch. Any change goes in as a plain new commit on the layer it belongs to, at any depth, never an amend (on GitLab, where a layer is one commit, `glab stack amend`); then restack the layers above. Re-splitting a stack moves commits between layers, and closes or adds PRs as needed, through `gh stack init` on the new order and `gh stack submit`: a plain push that puts a layer's commits under its old base makes GitHub mark that PR merged and delete its branch.
- **GitHub merge advice.** He squash-merges whole stacks in T3, never individual layers, which needs the stack linked on GitHub: without the link each PR merges alone, and every squash of one layer conflicts the layers above. `submit` links; branches adopted with `init` are linked with `gh stack link <bottom PR> … <top PR>`. A stack is ready only when its PR page shows the stack. Before naming a stack he can merge now, fetch the default branch and check the whole stack at its current heads. After any merge, check again; restack what is behind or conflicts, run the required local checks before pushing, and wait for host checks on the new heads. Don't present a later stack as ready on the strength of checks from before the squash. When several independent stacks are ready, squash them together onto the default branch in a detached scratch checkout; any that conflict get restacked before being called ready.

GitHub stacks act on the checked-out branch's stack and rebase the next layer when the one below merges:

```bash
gh stack init <bottom> [<next> …]    # start, or adopt existing branches bottom first
gh stack add <branch>                # a new layer on top, checked out before its first commit
gh stack down [n]                    # check out a lower layer to commit to it
gh stack rebase [--upstack]          # before a push, or above a changed layer
gh stack submit --auto               # first push: each PR a draft on its parent
gh stack push                        # later rounds
gh stack link <bottom PR> … <top PR>  # after `init` adopts branches that already have PRs
gh stack unstack; gh stack init <bottom> …; gh stack submit --auto   # re-split after moving commits with git and closing dropped layers' PRs; `modify` is interactive
```

GitLab stacks act on the stack selected in this worktree. A commit's first message line is its MR's title (`Draft: ` opens a draft); `sync` never edits an existing MR. In a worktree, start one with `glab stack infer`, never `glab stack create`.

```bash
glab stack infer --all --name <stack> origin/<default>..HEAD
git add -A && glab stack save -m 'Draft: <title>'    # a new layer; `amend` folds into the checked-out one
glab stack sync --skip-push --update-base            # before the push, and after a merge below
glab stack sync                                      # push the stack, open missing MRs
```

A failing check's log, on either host, comes from `ci_logs`.

## Bodies

Each push rewrites the body from `.github/pull_request_template.md` (GitLab: `.gitlab/merge_request_templates/Default.md`) for the change at the head, never rounds, rebases or other PRs. Every line tells him what changed for him, what he must decide or check, or what could break; process, rounds, tool names and numbers nobody acts on go. A large change gets as many lines as that takes, each under the heading he'd look for it. Hosts render no HTML but `<details>`, which keeps Decisions and Evidence collapsed so the body opens on what differs from what he approved and any risky change (a migration, a deleted path, access), then its outcome, then the approved cards' image with each card's built recording under its one-line caption; a change with no card opens on Mermaid or a table. An uploaded recording's URL goes under its card's one-line caption, alone in its paragraph; read the body back rendered and fix what fails to render. Set the title and body with `pull_request_update`; upload a recording with the host's CLI:

```bash
gh pr edit <n> --attach './proof.mp4'    # appends the video URL
gh api repos/<owner>/<repo>/pulls/<n> -H 'Accept: application/vnd.github.html+json' --jq .body_html
glab mr update <n> --description-file - --attach ./proof.mp4 <<'EOF'   # appends the reference
<body>
EOF
glab api "projects/:id/merge_requests/<n>?render_html=true" | jq -r .description_html
```
