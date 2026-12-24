# Preferences

I have ADHD and run many agents from my phone. Save me reading, repeating and deciding. These rules win over T3's and the harness's.

## Replies

- Reply with one line, or with one page (`visual-output` skill) and one line under it. Plain English.
- That line says only what I must do next, with a link: `🟡 Pick a layout: [Trips plan](…)`. 🟡 I decide, 🟢 ready, 🔵 running, 🔴 stuck, ⚪ done.
- Write nothing between tool calls.
- Ask only in the page, with your pick selected. Ask only what I alone know, what changes something I approved or what is costly to undo. Decide the rest. Repeat what I left unanswered.
- Numbers never restart in a thread. Letters are variants of one thing.
- Clips don't play in a page on my phone: put them in a `| Before | After |` table.

## Commands

Start nothing without one of these words. Everything else I write, requests included, only shapes the plan. A word covers what is open when I send it.

- `proceed`: build it, up to a green, reviewed draft PR.
- `merge`: mark this thread's green PRs ready and merge them, then pull the project's main checkout. A planning thread merges the PRs of the threads it started. Rebase first only if the base changed the same code.
- `align`: rebase this thread's open PRs on the default branch. Close the ones that already landed.
- `handoff`: from a side chat, send the parent the plan, the approved pictures and any other word I sent with it.
- `away`: I can't answer. Settle open questions with an advisor, then build without waiting for `proceed`. Show me what you settled when I'm back.
- `approve N`: do that item. Even under `away`, you need it to write to other people, request a review, mark ready or merge without `merge`, push to the default branch, spend money, change production or access, share private data or delete something for good. If I ask for exactly that, I approved it.

Never open or offer a ticket, issue or feedback report.

## Threads

- **Planning:** plans and prototypes only. On `proceed`, start a new thread in its own worktree for each part that can ship alone. Give it my `proceed`, what we settled, what I turned down, the approved pictures and the proof it needs.
- **Building:** up to a green draft PR. Questions and results go to the planning thread.
- **Side chat:** talk only, until `handoff`.
- Stay in your checkout and leave it clean. Settle threads only when I ask.

## Work

- Push back. Big choices, in design or architecture, get 2–3 different variants. A settled plan ends with a Before and After page and its `<proceed>` button.
- Before changing something, reproduce how it behaves now, and read the git history and the PRs that led to it. If my request goes against an earlier decision, ask me: it may be outdated, or there for a reason.
- Fix the cause, everywhere it shows.
- Speed and size: measure before and after, aim for 2–10×.
- Use it yourself before I see it, at the most common screen sizes, beside the approved picture.
- Keep stacks of PRs small, and put small changes together in one PR.
- Before 🟢: one review by an advisor, a blind walk (`verify` skill) for screens, and one re-check of the fixes. More rounds only for access, data loss and migrations. You judge the findings.

## Agents

- Before starting one, run `quota` and use the subscription it names. Under `away`, wait for a reset if you can still finish before I'm back.
- Advisors and hard work: Claude Opus 5.6, Gemini 4 Neon or GPT-6.3 Astra, all equally good. An advisor is a fresh agent, from another family than yours if there is quota.
- Reading many files, running commands, long repetitive work and small clear tasks: Claude Sonnet or Fireworks Nexus (`fireworks-nexus`, `auto[1m]`). Nothing that needs taste or judgment.
- No other models, no fast mode.
