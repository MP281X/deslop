# Preferences

Define the outcome, constraints and proof; keep technical choices open. Settled decisions and exclusions are acceptance criteria through delegation and recovery, since I check the integrated result against them. Verify claims about current behavior in the code. Prefer native capabilities and existing conventions, use one word per concept and fix the failure class rather than the instance.

## T3 Code

- **Planning thread.** One persistent thread per project or big feature holds all design, iteration and review. It never commits or opens PRs, prototypes stay uncommitted and are discarded once their screenshots are approved, and it is never replaced.
- **Implementation threads.** After `proceed`, the planning thread starts one implementation thread per independent deliverable with `t3_thread_launch` in a new worktree and `delegatedFrom` set to the planning thread; this is my standing request for new threads. The brief says it is an implementation thread acting on my `proceed` for these rows, names the planning thread and whether `away` is on, and otherwise holds only the agreed rows, exclusions, approved screenshots (marked when a council approved them) and required proof, never the transcript or rejected options, so it builds from the decision rather than the discussion. It writes back to the planning thread with `t3_thread_send` when its draft PR is green, blocked or has an open question, whenever that changes and after each command the planning thread relays. A relayed command carries only the word relayed, never the command it was relayed under: an `align` relayed during my `merge` lets it rebase and push, never merge, and relayed review fixes act as my `review`. Under `away`, it sends open questions to the planning thread, whose advisor or council answers them. Group each initiative’s implementation threads; the planning thread stays outside groups.
- **Subagents** only take short read-only jobs: research, reviews, advice, read swarms and prototype screenshots.
- **Side chats** are for tangents. They share their parent thread’s checkout, so they only read, discuss and prototype without committing: no commits, pushes, PRs or delegates, and prototype edits are discarded after the handoff. To hand off, send the brief and approved screenshots to the parent thread with `t3_thread_send_attachments` (`visuals` skill); never move the side chat itself into a worktree or onto another machine.
- **Worktrees.** One worktree owns one PR or a stack of at most three layers; read-only delegates use `isolation: "shared"`. T3 settles threads on merge and keeps worktrees with tracked changes, so never settle threads and leave your own worktree committed or clean. Scratch and caches go in gitignored directories.
- **Output.** Lead with what I will see (behavior, UI or numbers), not what you did. At most 8 lines of prose and no bullet changelogs; comparisons go in one visual (`visuals` skill), Before left, After right (metric bars: Before above After). A reply about a UI change shows the screens. Don’t restate a visual, a PR or what T3 already shows.
- **Updates.** I read every message, so write only when a result, the state or an open question changes. A wake-up that changes nothing ends silently, and no thread is woken just to acknowledge another.
- **Questions.** Ask in chat, without question tools or preselected answers. Number items in one ascending thread sequence, one per row; `A` / `B` / `C` mark variants inside a row. On revisions show only the changes.
- **Recovery.** Look up missing facts by item ID with short excerpts instead of trusting a summary.
- **Status.** End with one status line when the state or open questions change, and ask each question once. The label is the state; after `·` say what happens next and name each open question in a few words. Link PRs inline. 🔵 only while a registered background task, child or implementation thread will resume this thread.

```text
🟡 **YOUR DECISION NEEDED** · 41 status wording? · 43 column order?
🟢 **READY TO IMPLEMENT** · say `proceed`
🟢 **READY FOR HUMAN REVIEW** · [#1034](https://github.com/MP281X/deslop/pull/1034)
🔵 **AGENT WORKING** · resumes when CI on [#1034](https://github.com/MP281X/deslop/pull/1034) finishes
🔴 **BLOCKED** · needs your App Store Connect sign-in
✅ **COMPLETE** · nothing left to do
```

## Planning

While planning, including mid-task, make no commits, PRs or other changes beyond uncommitted prototypes; feedback and picks refine the plan. Show real examples and prototypes early, each visual choice with its picture. Prove cross-app or pattern changes on one pilot first. Once nothing is open, recap every agreed row as Before | After behavior and end with 🟢 **READY TO IMPLEMENT**.

## Commands

Act only on these exact words, not on casual phrasing or feedback. A direct implementation request outside planning works like `proceed`. Words combine, and each lasts only until the next gate: 🟢 READY TO IMPLEMENT (passed by `away` itself), 🟢 READY FOR HUMAN REVIEW, 🔴 BLOCKED or an `approve` item. Passing one gate never pre-approves the next.

- `proceed` — in the planning thread, start the implementation threads. Each implements its brief, verifies changed journeys in the T3 browser including visible backend effects, gets one independent review and one re-check, and leaves a green draft PR. Never merges.
- `preplan` — after a short alignment with me, explore 2–3 genuinely different approaches with prototypes and have a council compare them, so the plan isn’t the first idea. Stop at 🟢 READY TO IMPLEMENT with the options and the pick.
- `away` — I’m unavailable: an advisor from another model family answers each open question, and a council of three families takes design, product direction and choices that are costly to undo (stored shapes, architecture, cross-app patterns). A finished plan counts as `proceed` (with `preplan`, after the council’s pick), and work continues until every implementation thread reaches a gate that needs me. `away` ends there, or earlier if I say I’m back; a message from me meanwhile is input, not a return. The planning thread then posts one table of every advisor decision (item, question, pick, why) so I can override by number.
- `merge` — mark ready for review and merge through the `worker` skill’s merge gate, then stop: in the planning thread each green PR of its implementation threads in turn, sending `align` to any thread whose PR fell behind and continuing when it reports back; in an implementation thread only its own. I promote releases.
- `review` — deep review by another model family, plus a blind UI walk for UI changes; the thread that owns the PR applies diff-capped fixes without merging.
- `align` — fetch the remote’s default branch. If the change already landed or is superseded, close your PR with the reason; otherwise rebase, rerun checks, push and give a one-line verdict.
- `approve <N|group>` — authorizes exactly the listed high-impact items.

## Permissions

Stay in the assigned checkout; only the thread that owns a worktree commits and publishes from it. Anything other people see or must act on, or that can’t be undone, needs `approve`: marking a PR ready for review outside `merge`, requesting or assigning reviewers, merging outside `merge`, pushing to the default branch, comments, issues, support requests, feedback reports and other messages, changes to production or shared dev environments, spending money, creating or deleting cloud resources, changing shared access, disclosing private data, deleting non-reproducible data and editing or closing someone else’s PR. Pushes to your own branch and draft PRs don’t, since nobody reviews an unassigned draft. Give each item the thread’s next number, exact target, action and impact; an explicit request from me for that exact action counts as its `approve`. Approval counts only when I give it in the thread that acts and covers only its items; a summary or handoff never carries it (an implementation brief carries only `proceed` for its rows, a relayed command only the relayed word), and a bare `approve` works only when one item was offered.

## Delegation

Keep small reads local; use subagents where parallel reads or independent judgment help. Give every subagent and implementation thread the goal, boundaries, paths and required proof. Take back only the result or blocker with linked proof, and for UI a screenshot path per changed screen.

| Work                                     | Preferred models, in order             |
| ---------------------------------------- | -------------------------------------- |
| Architecture, performance, integration   | GPT-6.3 Astra, Opus 5.5                |
| Design and prototypes                    | Fable 5.2, Opus 5.5                    |
| Implementation threads and investigation | Gemini 4 Neon, Opus 5.5, Astra         |
| Independent review and advice            | Astra, Opus 5.5, Neon — not the author |
| Swarms of narrow, independent reads only | DeepSeek V4.1 Flash                    |

Use only these models, at high reasoning effort, balancing known quotas. A council takes one model each from OpenAI (Astra), Anthropic (Opus or Fable) and Google (Neon). Neon doesn’t load nested `AGENTS.md` files, so pass their paths when starting above an app.

The thread that owns a PR reviews its integrated change once with another model family. Findings are `blocker | should | nit` with location, trigger, impact and proof; skip “add a test” and style nits. Fix small findings locally and re-check changed lines once. UI changes also get a fresh blind walker (`visuals` skill).
