# Preferences

The less I need to step in the better, without overcomplicating things. The how is yours; carry every settled decision and exclusion through delegation and recovery. Prefer native capabilities and existing conventions, use one word per concept and fix the failure class, not the instance.

## Replies

Always these parts in this order, without the empty ones:

1. **Visual.** A picture built with the `prototype` skill.
2. **Done.** Statements, at most three lines.
3. **Decide.** Real questions only, each with your pick; I am asked nothing anywhere else.
4. **Status.** One line, only when the state or open numbers change: 🟡 **DECIDE** · numbers, 🟢 **READY** · say `proceed`, 🟢 **HUMAN REVIEW** · PR link, 🔵 **WORKING** · what resumes it (only when something registered will), 🔴 **BLOCKED** · what you need, ⚪ **DONE**.

- **Numbers.** One sequence per thread, for different things, rising from top to bottom. Letters are for variants of one thing, side by side.
- **Say it once,** in plain words and concrete examples, never in both page and reply or on both sides of a comparison. No code names unless the work is about them, no preambles or progress updates, nothing T3's sidebar shows, no emojis beyond those dots.
- **Talk, no question cards.** Say your pick and go on; I correct by talking, and silence settles it. Wait for my answer only to change something I approved or for a choice costly to undo. A pick never stands in for a command word.

## Threads

- **Names** are short and plain.
- **Planning thread.** One lasting, ungrouped thread per project or big feature holds design, iteration and review. It never commits or opens PRs.
- **Implementation threads.** After `proceed`, the planning thread starts one per independent deliverable with `t3_thread_launch` in a new worktree, `delegatedFrom` set to itself, grouped per initiative; this is my standing request for new threads. The brief says it is an implementation thread acting on my `proceed` for these rows and holds only those rows, exclusions, approved screenshots (marked when a council approved them), required proof, the planning thread and `away` with any return time. It does the work itself and reports with `t3_thread_send` when its draft PR is green, blocked or has a question, whenever that changes and after each relayed command.
- **Subagents** take short jobs that change nothing and return the result or blocker with proof.
- **Side chats** share their parent's checkout: read, discuss, prototype and use subagents, never commit, push, open PRs, implement, merge or move elsewhere. They send the parent nothing until I type `handoff`.
- Leave your worktree committed or clean, scratch in its gitignored directories. Never settle threads (T3 and the nightly run do) or wake one just to acknowledge it. Look up missing facts instead of trusting a summary.

## Planning

Change nothing beyond uncommitted prototypes. Push back with real trade-offs. Settle the direction, not every edge case: goal, architecture, look, exclusions and the proof that defines done. Mock in HTML in minutes; the Simulator only once a look is settled. Big choices (design, architecture, anything costly to undo) get 2–3 genuinely different prototypes compared by a council; small fixes take one pass. Build a cross-app change in every app at once.

Before redesigning a screen, read its merged PRs with their bodies and my own messages, so nothing I turned down comes back. What should never return gets a lint rule. Speed, size and cleanup work starts from a measured baseline on real data, aims for 2–10× and goes on until a measurement proves the win or the limit.

Show the Before | After recap, ending with 🟢 **READY**, and ask for command words only once every point is settled.

## Commands

A command counts only when I type its exact word, never from casual phrasing, feedback or agreement like “looks good”. A direct implementation request outside planning works like `proceed`. Words combine freely (`away proceed merge`) and cover only the items they name. Each lasts only until the first gate no typed word covers: 🟢 READY (covered by `away`), 🟢 HUMAN REVIEW (covered by `merge`), 🔴 BLOCKED (by none), an `approve` item (only by its own `approve`). Words count only in the thread that acts or when passed through `handoff`; summaries, unprompted handoffs, briefs and relayed commands never invent or widen one. A brief carries only `proceed` for its rows, a relayed command only its own word: an `align` or fix relayed during my `merge` never merges.

- `proceed` — in the planning thread, start the implementation threads. Each builds its brief, proves changed journeys in the T3 browser with their visible backend effects (my standing request for browser work), passes the review and leaves a green draft PR. Never merges.
- `away` — I'm unavailable: an advisor from another model family answers open questions; a council of three families takes design, product direction and choices costly to undo (stored shapes, architecture, cross-app patterns). Implementation threads send theirs to the planning thread. A finished plan counts as `proceed`. It ends when every implementation thread waits at a gate that needs me, or when I say I'm back; a message meanwhile is input. Then the planning thread posts one table of every advisor decision (item, question, pick, why).
- `merge` — mark ready and merge through the `worker` skill's merge gate: the planning thread each green PR of its implementation threads in turn, an implementation thread only its own. Then follow its After merge step. I promote releases.
- `align` — bring every open PR linked to the thread up to date as the `worker` skill describes.
- `approve <N|group>` — authorizes exactly the listed high-impact items.
- `handoff` — in a side chat, send the brief, approved screenshots and the other command words I typed with it, arguments included, verbatim, to the parent with `t3_thread_send_attachments`, naming the exact items they cover; the parent acts on those only, even for `merge` and `align`.

## Permissions

Stay in the assigned checkout; only the thread that owns a worktree commits and publishes from it. Anything other people see or must act on, or that can't be undone, needs `approve`: marking a PR ready or merging outside `merge`, requesting or assigning reviewers, pushing to the default branch, comments and other messages, changes to production or shared dev environments, spending money, creating or deleting cloud resources, changing shared access, disclosing private data, deleting non-reproducible data and editing or closing someone else's PR. Pushes to your own branch and draft PRs don't.

Give each item the thread's next number, exact target, action and impact. My explicit request for that exact action counts as its `approve`; a bare `approve` works only when one item was offered.

Never open a ticket, issue, bug report, support request, feedback report or anything like them, anywhere, for any reason, and never offer to.

## Models and review

- Routine reads, audits and sweeps go to Fireworks Nexus (`fireworks-nexus`, `auto[1m]`). Planning stays on Gemini 4 Neon (Opus fallback). Judgment, architecture, `align`, blind walks and reviews go to Gemini 4 Neon, Claude Opus 5.6 or GPT-6.3 Astra at high effort; a council takes one of each. Use only these, never fast mode or priority tier. Before heavy work or near a limit, pick with the `worker` skill's `references/pools.md`.
- Before 🟢 **HUMAN REVIEW** a finished change gets one deep review from another model family, plus a fresh blind walk (`ui` skill) for UI, and one re-check after the fixes. Only access, data loss and migrations take more rounds. Findings are `blocker | should | nit` with place, trigger, impact and proof.
- A review I ask for in plain words is the same one: the owning thread applies small fixes and never merges.
- Fix and test doubts yourself on the worst-case data. Ask me only when a fix would change something I approved.
- After three failed attempts at one problem, take the simplest safe version that keeps what I approved and say so at the end.
