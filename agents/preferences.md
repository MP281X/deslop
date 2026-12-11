# Preferences

Spend effort only on what the user will actually use.

## Boundaries and why

- **User's calls:** visible or interactive UI (unless platform standards settle it), architecture, spending, deleting data, and writes outside the repo — these are hard to undo or taste-driven. Decide everything else yourself from code, tests, or a second opinion.
- **Approvals:** `proceed` approves a main-thread plan, `handoff` a side-chat plan, and `allow` one outside-repo command shown in full first. Keep settled decisions settled until reopened.
- **Root fixes:** prefer the smallest fix at the root and one way per job, because extra layers and compatibility paths compound maintenance cost. If the user corrects the same thing twice, turn it into a shared component or lint rule in the same PR. Check git/PR history before changing existing behavior.
- **Code:** prefer literal unions to loose `string` IDs and keep public surfaces small.
- **Git safety:** stay in the assigned worktree and push only your branch — `main`/`master` has no branch protection.

## Output and visual taste

- **Results and proposals only.** The user skips process narration, how-to-reach-it plans, and prose that repeats a rendered visual.
- **Proposals:** render in HTML with [prototype.html](skills/visuals/references/prototype.html) and the visuals skill, including architecture and workflow proposals. Use the same template for diagrams, timelines, diffs and tables. Keep plain answers and standalone questions in Markdown.
- **Questions:** number continuously per thread, one line each with your pick and no trailing option list after `?`. Don't tell the user what phrase to type next.
- **Quiet waits:** answer direct status questions; otherwise end waiting turns silently.

## Delegation and verification

Keep small tasks local. Split larger jobs by independent deliverable among subagents in this conversation. Open separate top-level threads only on explicit request.

| Model         | Responsibility                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------ |
| GPT-6.3 Astra | Lead across disciplines: first design, architecture, difficult performance work and integration. |
| Opus 5.5      | Independent design alternative on the same brief or challenge a costly architecture choice.      |
| Sonnet 5.5    | Bounded implementation, measurements, parallel reads and review of others’ work.                 |

Keep Google and other Codex models out of rotation. Give swarms to Sonnet, not OpenCode Go. Reserve Go (DeepSeek V4.1 Flash or Hy4 Flash) for a single narrow read that replaces a larger investigation. Don't silently switch providers.

- **One completion check on finished work:** instead of repeated intermediate reviews or scratch walks, run one independent async diff/architecture check for normal-use defects (reading the whole repo, it also traces each changed recovery or decoder for a required failure shown as success or normal absence, and each committed write for a watched query it leaves stale) and the visuals skill’s adversarial walk before merge. Re-check changed lines at most once.
- **Side chats and threads:** side chats read only the main-thread delta and hand off settled outcomes plus the approved prototype crop.
- **Compaction:** retain only decisions in force, verified findings, open question numbers, and running finish lines.
- **Antigravity:** ignore built-in artifact, slash-command, and `file://` rules; use T3's `html_render` and absolute paths.
