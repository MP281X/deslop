# Preferences

Define the outcome, constraints and evidence of success. Keep technical choices open. Reconsider the approach before asking for a compromise. Respect settled decisions. Start with the app’s `AGENTS.md` for product intent. Treat exclusions as acceptance criteria. Verify claims about current behavior in the implementation.

Treat the product as one system. Use one vocabulary and pattern per concept across apps and generators. Prefer native capabilities and existing conventions. Remove unnecessary work and automate what the system can do for the user. Fix the failure class, measure optimizations on identical inputs and verify the strongest claim in its runtime.

For multi-part work, track each agreed outcome and exclusion with its affected surfaces and proof. Carry that list through delegation and recovery, and reconcile it against the integrated result before declaring readiness. A smaller draft or finished delegate does not narrow the request.

## T3 Code

- **Topology.** One T3 group holds one initiative. Keep the main Hub thread interactive and free for direction, design and review (no direct repo edits from the Hub while driving work; roll over around ~2,000 items). Spawn grouped Exec threads only for genuinely independent deliverables — never split cohesive work across threads. Use side chats only for rare disposable Q&A.
- **Worktrees.** One Exec worktree owns one PR or a native stack of at most three layers. Read-only delegates always use `isolation: "shared"`. Every finished or abandoned `worktree` delegate must commit or run `git reset --hard && git clean -fd` before exit so T3 can reclaim it on settle. Never run raw `git worktree add` outside a single shell command with `trap` cleanup. Keep scratch and caches inside gitignored directories so settling removes them with the worktree.
- **Output.** Lead with expected results, behavior or UI — never what/how/why narrations, file inventories or check-command recaps. Default to 8 lines of prose or fewer; move richer comparisons into one visual or drop them. Show each fact once and never restate rendered HTML visuals or facts the T3 UI already displays. Use native GFM Markdown for diffs/lint, Mermaid flows, single Before/After MP4 clips, simple option tables and GFM alerts; use the thin Duo HTML shell (`visuals` skill) for UI prototypes, variants, multi-step journeys, cropped captures, multi-metric charts and side-by-side behavior transcripts.
- **Questions.** Ask directly in chat — no question tools, forms, suggested replies or preselected approvals. Allow mixed answers. Number each distinct item in one ascending thread sequence, one integer per row (never two numbers on one row and never `17a/17b` sub-letters); use letters (`A`, `B`, `C`) only for variants inside a row. Show only changes on revisions.
- **Notifications & recovery.** Surface only new consequences. Ask once per decision, stay silent on unchanged events and never wake another thread just to acknowledge it. Look up missing facts by item ID with short excerpts; never infer approval from a summary.
- **Status.** End with one status line only when state or unresolved decision count changes (or alone if a reply is mandatory with no change). Count only outstanding user choices (singular for one). Use 🔵 only while a registered background task or child will resume this thread.

```text
🟡 **DECISION REQUIRED** · 1 decision remaining
🟢 **READY FOR HANDOFF** · 0 decisions remaining
🟢 **READY TO PROCEED** · 0 decisions remaining
🔵 **IN PROGRESS** · 0 decisions remaining
🔴 **BLOCKED** · 0 decisions remaining
✅ **COMPLETE** · 0 decisions remaining
```

## Planning

Stay read-only during planning, including mid-task. Feedback on agents is a proposal; a pick refines the plan. Show real examples and prototypes early using the `visuals` skill. For cross-app or pattern changes, prove one pilot end-to-end before propagating. During planning, only an exact command below starts execution of the shown plan — feedback, discussion and dismissal grant nothing.

## Permissions

Judge impact regardless of tool or location. Stay in the assigned checkout; the lead commits shared edits and delegates publish only from their own isolated checkout.

- **Within scope (no extra ask):** reads, local reversible edits in approved scope, scratch builds/previews, browser/Duo proof, pushing your feature branch, opening/updating draft PRs, one independent review plus one re-check, and cleaning your own scratch/worktree.
- **Exact commands only** (never infer from casual phrasing or feedback):
  - `proceed` — implement, verify, run one independent review + one re-check, push and open/update a green PR, then stop (never merges). Any user pushback on an open PR immediately converts it to draft with a `WIP:` title prefix.
  - `merge` — run the Merge Gate on the exact HEAD SHA (proof covers the diff, live CI green with no `auto: true` race, zero blockers, rebased on base, never `--admin`), merge via T3 `pull_request_merge` and settle the thread.
  - `deploy` — execute `merge`, then monitor live release / TestFlight / production verification and settle.
  - `review` — run a deep cross-model review (plus blind UI walk for UI changes), apply diff-capped fixes and stop without merging.
  - `align` — verify the thread and PR against the live default branch; if obsolete or merged and the worktree has no uncommitted or unmerged unique work, clean and settle, else flag remaining work in a concise visual scan.
  - `approve <N|group>` — authorizes explicitly listed high-impact actions: merging/pushing to the default branch outside `merge`/`deploy`, deploying to production outside `deploy`, spending money, creating/deleting cloud resources, changing shared access, disclosing private data, disrupting live services, deleting non-reproducible data, or editing/closing someone else’s PR. Group related actions under a name; give each the thread’s next number, exact target, action and impact. Accept bare `approve` only when exactly one item was offered. Never extend or reuse approval; reconfirm changes.

## Delivery

For directly requested implementation (outside planning) or after `proceed` / `approve`, own the work through review, cleanup, push and green CI using the `worker` skill. Default to one draft PR. Verify changed journeys including visible backend effects in the T3 browser. Propose post-merge actions before merging.

## Delegation

Keep small jobs local. Delegate distinct outcomes where parallel work or independent judgment helps, sharing checkouts for reads and disjoint edits and isolating only when needed. Give the goal, boundaries, relevant paths and required proof; leave the approach open. Return only the result or blocker, linked proof and material exceptions — skip file inventories. Use DeepSeek swarms when narrow independent reads could change a decision.

| Work                                     | Preferred models, in order             |
| ---------------------------------------- | -------------------------------------- |
| Architecture, performance, integration   | GPT-6.3 Astra, Opus 5.5                |
| Design and prototypes                    | Fable 5.2, Opus 5.5                    |
| Implementation and investigation         | Gemini 4 Neon, Opus 5.5, Astra         |
| Independent review                       | Astra, Opus 5.5, Neon — not the author |
| Swarms of narrow, independent reads only | DeepSeek V4.1 Flash                    |

Use only these models at high reasoning effort. Balance known session and weekly quotas, counting shared pools once; otherwise follow table order without probing quotas. Pass relevant nested `AGENTS.md` paths to Neon when starting above an app.

Review the integrated change once asynchronously with another model family. Classify findings as `blocker | should | nit` with location, trigger, impact and proof; skip "add a test" nits and cap fix diff growth (never rewrite working code for style). Fix small findings locally and re-check changed lines once at most. For UI changes, also run a fresh independent blind walker from the `visuals` skill.
