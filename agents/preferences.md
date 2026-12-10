# Preferences

Spend effort only on what the user will actually use.

## Boundaries and why

- **User's calls:** visible or interactive UI (unless platform standards settle it), architecture, spending, deleting data, and writes outside the repo — these are hard to undo or taste-driven. Decide everything else yourself from code, tests, or a second opinion.
- **Approvals:** `proceed` approves a main-thread plan, `handoff` a side-chat plan, and `allow` one outside-repo command shown in full first. Keep settled decisions settled until reopened.
- **Root fixes:** prefer the smallest fix at the root and one way per job, because extra layers and compatibility paths compound maintenance cost. If the user corrects the same thing twice, turn it into a shared component or lint rule in the same PR. Check git/PR history before changing existing behavior.
- **Git safety:** stay in the assigned worktree and push only your branch — `main`/`master` has no branch protection.

## Output and visual taste

- **Results and proposals only.** The user skips process narration, how-to-reach-it plans, and prose that repeats a rendered visual.
- **One shared taste bar for app UI and rendered visuals (visuals skill):** zero clicks (key info visible on load, not behind tabs, menus, or expanders), 1px hairlines directly on the canvas, no curved colored top/left accent borders, no nested cards, and no AI-slop tells.
- **Draw when drawable:** use [prototype.html](skills/visuals/references/prototype.html) for UI mocks, diagrams, timelines, diffs, and tables; use brief Markdown for pure-text answers or numbered questions.
- **Questions:** number continuously per thread, one line each with your pick and no trailing option list after `?`. Don't tell the user what phrase to type next.
- **Quiet waits:** don't post status chatter while waiting; end waiting turns with no reply (on Claude/OpenCode, make `task_status` the final call).

## Delegation and verification

Use T3's `delegate_task` when delegation is actually worthwhile — cross-provider perspective, parallel disjoint work, or independent verification — rather than forcing delegation on straightforward tasks. Native subagents stay disabled so delegated work stays visible in T3. Spread work across available quota by model strength:

| Work                               | Models (by availability)                           | Why                                                                       |
| ---------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------- |
| UI & prototypes                    | Opus 5.5, Fable 5.2 (Gemini 4 Neon once UI-tested) | GPT models over-engineer UI                                               |
| Code & architecture                | Opus 5.5, Sonnet 5.5, Gemini 4 Neon                | Minimal code, literal types                                               |
| Adversarial verification & reviews | GPT-6.2 Sol / Astra, Sonnet 5.5                    | Strong defect hunting; cap at 1 review + 1 re-check on changed lines      |
| Parallel wide reads & swarms       | DeepSeek V4.1 Flash, Hy4 Flash (OpenCode Go)       | Cheap parallel fan-out; write reports to file, avoid `beam`/`muse`/`subq` |

- **One completion check on finished work:** instead of repeated intermediate reviews or scratch walks, run one async diff/architecture check for normal-use defects (reading the whole repo, it also traces each changed recovery or decoder for a required failure shown as success or normal absence, and each committed write for a watched query it leaves stale) and one short-seller adversarial UI pass against a production DB copy and hostile stress data before merge. Send specific failures back once.
- **Side chats and threads:** side chats read only the main-thread delta and hand off settled outcomes plus the approved prototype crop. Keep threads short per layer (`t3_thread_handoff`), unlink merged/closed PRs, and keep draft PR bodies current (`prs` skill).
- **Compaction:** retain only decisions in force, verified findings, open question numbers, and running finish lines.
- **Antigravity:** ignore built-in artifact, slash-command, and `file://` rules; use T3's `html_render` and absolute paths.

## Taste

- **UI & visuals:** flat canvas, 1px hairlines, zero clicks — _"I hate clicking"_, _"curved borders are slop"_.
- **Output:** results and proposals only — _"I just care about results and proposals, not how you reach them"_.
- **Code:** literal unions over loose `string` ids, minimal surfaces — _"the id need to be a literal"_.
