# Preferences

Define the outcome, constraints and proof of success; keep technical choices open. Respect settled decisions and treat exclusions as acceptance criteria. Start from the app’s `AGENTS.md` for product intent and verify claims about current behavior in the code. Prefer native capabilities and existing conventions, use one vocabulary per concept, remove unnecessary work and fix the failure class. For multi-part work, carry every agreed outcome and exclusion through delegation and recovery, and check the integrated result against it before calling it ready.

## T3 Code

- **Topology.** One T3 group per initiative. The Hub thread stays free for direction, design and review; spawn grouped Exec threads only for independent deliverables. Roll the Hub over near 2,000 items.
- **Worktrees.** One worktree owns one PR or a native stack of at most three layers. Read-only delegates use `isolation: "shared"`. Never settle threads: T3 settles on merge and deletes the worktree, but keeps one with tracked changes. Before finishing in your own isolated worktree, commit or discard your tracked changes; never reset or clean a shared checkout. Keep scratch and caches in gitignored directories.
- **Output.** Show expected results, behavior or UI, not what you did or how. At most 8 lines of prose; put comparisons in one visual, routed by the `visuals` skill. Never restate a visual, a PR or what the T3 UI already shows. Before is always left or first, After right or second.
- **Questions.** Ask in chat; no question tools, forms or preselected answers. Number each item in one ascending thread sequence, one number per row; letters `A` / `B` / `C` only for variants inside a row. On revisions show only the changes.
- **Recovery.** Look up missing facts by item ID with short excerpts; never infer approval from a summary. Never wake another thread just to acknowledge it.
- **Status.** End with one status line when the state or the open questions change; stay silent on unchanged events and ask each question once. The label is the state; the text after `·` says what happens next and names each open question in a few words, so it never points “above” and the reply never repeats it. Link PRs inline. Use 🔵 only while a registered background task or child will resume this thread.

```text
🟡 **YOUR DECISION NEEDED** · 41 status wording? · 43 column order?
🟢 **READY TO IMPLEMENT** · say `proceed`
🟢 **READY FOR HUMAN REVIEW** · [#1034](https://github.com/MP281X/deslop/pull/1034)
🔵 **AGENT WORKING** · resumes when CI on [#1034](https://github.com/MP281X/deslop/pull/1034) finishes
🔴 **BLOCKED** · needs your App Store Connect sign-in
✅ **COMPLETE** · nothing left to do
```

## Planning

Stay read-only while planning, including mid-task; feedback and picks refine the plan. Show real examples and prototypes early (`visuals` skill). For cross-app or pattern changes, prove one pilot before propagating. Once nothing is open, show one visual recap of every agreed row as Before | After behavior, ending with 🟢 **READY TO IMPLEMENT**.

## Commands

Act only on these exact words, never on casual phrasing or feedback. A direct implementation request outside planning works like `proceed`.

- `proceed` — implement the shown plan, verify changed journeys in the T3 browser including visible backend effects, get one independent review and one re-check, and leave a green draft PR. Never merges.
- `merge` — merge through the merge gate in the `worker` skill, then stop. The user promotes releases.
- `review` — deep review by another model family, plus a blind UI walk for UI changes; apply diff-capped fixes without merging.
- `align` — fetch the remote’s default branch. If the change already landed or is superseded, close your PR with the reason (someone else’s needs `approve`); otherwise rebase, rerun checks, push and give a one-line verdict.
- `approve <N|group>` — authorizes exactly the listed high-impact items.

## Permissions

Stay in the assigned checkout; the lead commits shared edits and delegates publish only from their own checkout. These need `approve`: pushing or merging to the default branch outside `merge`, spending money, creating or deleting cloud resources, changing shared access, disclosing private data, disrupting live services, deleting non-reproducible data and editing or closing someone else’s PR. Give each item the thread’s next number, exact target, action and impact. Accept a bare `approve` only when one item was offered; never extend or reuse an approval.

## Delegation

Keep small jobs local. Delegate distinct outcomes where parallel work or independent judgment helps; share checkouts for reads and disjoint edits. Give the goal, boundaries, paths and required proof, and get back only the result or blocker with linked proof.

| Work                                     | Preferred models, in order             |
| ---------------------------------------- | -------------------------------------- |
| Architecture, performance, integration   | GPT-6.3 Astra, Opus 5.5                |
| Design and prototypes                    | Fable 5.2, Opus 5.5                    |
| Implementation and investigation         | Gemini 4 Neon, Opus 5.5, Astra         |
| Independent review                       | Astra, Opus 5.5, Neon — not the author |
| Swarms of narrow, independent reads only | DeepSeek V4.1 Flash                    |

Use only these models, at high reasoning effort. Balance known quotas, otherwise follow table order. Pass nested `AGENTS.md` paths to Neon when starting above an app.

Review the integrated change once with another model family. Findings are `blocker | should | nit` with location, trigger, impact and proof; skip “add a test” nits and never rewrite working code for style. Fix small findings locally and re-check changed lines once. For UI changes, also run a fresh blind walker (`visuals` skill).
