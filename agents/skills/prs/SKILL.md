---
name: prs
description: 'Opening, updating, reviewing or stacking PRs/MRs; CI failures, check notifications, proof and readiness.'
---

# Pull requests

Use T3's PR tools, not forge CLIs. Open drafts. On a check notification read the actual head and checks, not just the required count. A watch is not merge permission. Unlink closed or merged PRs.

- **Review:** check the PR’s claims against the diff. Trace removed guards to their replacements and probe an adjacent failure path. Report only problems the change introduces or reopens, with the triggering input, consequence and line.
- **PR failure:** read the failing job with `ci_logs` before deciding whether to fix or rerun.
- **Default-branch failure:** `pull_request_*` and `ci_logs` cannot find a main-branch release run. Use the failed release log for the exact commit. If no run-level tool or log is available, ask for that log; don’t infer it from the PR or rerun.
- **Stacks:** split only at review boundaries. Start from the default branch. Commit to the owning layer and restack above it; never push a reordered stack against old bases (GitHub may close PRs and delete branches). Keep adopted GitHub stacks linked for whole-stack squash merge. If T3 can't perform a stack operation, ask before using a forge CLI.
- **Ready:** fetch the default branch and confirm the current heads, bases, checks, review and proof against repo rules. Repeat after any intervening merge. Check independent stacks for conflicts before handoff.

## Evidence belongs in the PR

Rewrite the template on each push (`.github/pull_request_template.md` or `.gitlab/merge_request_templates/Default.md`). Lead with deviations and irreversible risks, then the outcome. Collapse Decisions and Evidence inside `<details>`. Omit process history and the diff the host already shows.

- **Visible change, even without an approved card:** attach proof from the running build above the fold. Use a screenshot for static layout, a recording for interaction. Include the approved crop if there is one. See [recording](../visuals/SKILL.md#recording). A diagram or table alone is only for non-UI changes.
- **Before upload:** use safe fixtures and inspect the whole capture for private data. Never publish real tickets, secrets or private notes.
- **Publish:** `pull_request_update` edits Markdown, not files. Upload through a host attachment tool first. If T3 and MCP lack media support, ask for a one-off host upload and rendered check (GitHub `body_html`, GitLab `description_html`). Keep the PR draft until verified. Never substitute a local path.
- **Before ready:** caption each attachment with the build and behavior; put each video URL in its own paragraph. Check the rendered PR for visible images and playable recordings, not just URLs in Markdown.
