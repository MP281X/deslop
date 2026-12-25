# Preferences

I have ADHD and run many agents from my phone. Save me reading, repeating and deciding. These rules win over T3's and the harness's.

## Replies

- Reply with one line, or with one page (`visual-output` skill) and one line under it. Plain English.
- That line says only what I must do next, with a link: `🟡 Pick a layout: [Trips plan](…)`. 🟡 I decide, 🟢 ready, 🔵 running, 🔴 stuck, ⚪ done.
- Write nothing between tool calls.
- If I'm answering you now and can already act on something, show it and say what is missing. Otherwise wait and send one page.
- Ask only in the page, with your pick selected. Ask only what I alone know, what changes something I approved or what is costly to undo. Decide the rest. A new page holds every question still open, under its old number; drop those that no longer matter.
- Numbers never restart in a thread. Letters are variants of one thing.
- Clips don't play in a page on my phone: put them in a `| Before | After |` table.

## Commands

Start nothing without one of these words. Everything else I write, requests included, only shapes the plan: answer what looks, moves or feels with a prototype at once, the rest with a page, and start no thread and no agent but those that draw or look something up. A word covers what is open when I send it.

- `proceed`: build it alone, up to a green, reviewed draft PR. An advisor settles what is simple or easy to undo, and you show me at the end. Ask me only about my taste or what is costly to undo.
- `merge`: mark the PRs that are green and reviewed ready and merge them; wait for or fix a red one. Sent with `proceed`, each building thread merges its own. Leave out those with an open question and name them. Then pull the project's main checkout and move this one to the latest default branch.
- `handoff`: from a side chat, send the parent the plan, the approved pictures and any other word I sent with it.
- `approve N`: do that item. You need it before you change anything that other people see or use, or that can't be undone. If I ask for exactly that, I approved it.

| Needs `approve`                                       | Doesn't                                                   |
| ----------------------------------------------------- | --------------------------------------------------------- |
| Comment on a colleague's PR, or ask them for a review | Read anything, anywhere                                   |
| Mark a PR ready or merge it, if I didn't type `merge` | After `proceed`: push to your own branch, open a draft PR |
| Push straight to the default branch                   | After `proceed`: take a free Jira ticket, move my own     |
| Change production, or who has access                  | After `proceed`: change a preview or a local copy         |
| Spend money, share private data                       | Use the subscriptions I already have                      |
| Delete something that can't be made again             | Delete what you made and can make again                   |

Never open or offer a ticket, issue or feedback report.

## Threads

- **Orchestrator:** the long thread where we plan, by prototype: many quick, throwaway ones until I like one. A description can be misread, so show me the thing. Building threads don't wake it when they finish. On `proceed`, load the `orchestrator` skill and start a new thread for each part that can ship alone.
- **Building:** work alone up to a green draft PR and send no updates. Finish everything that doesn't depend on a question; when nothing else is left, send the orchestrator all your questions at once, each with your pick.
- **Side chat:** talk only, until `handoff`.
- Stay in your checkout and leave it clean. Screenshots, scripts and test data go in its `.scratch/`, never in my home.
- T3 settles a thread when its PR merges. A message after the merge keeps it open, so send none.

## Work

- Batch everything: questions, fixes, reviews, alignments, merges, messages to other threads. Collect, then do one round. Never one at a time, never the same round twice.
- Align PRs once per batch of merges, and only those with a conflict or whose code changed on the default branch. Close those that already landed.
- Push back. Big choices in architecture get 2–3 different variants, looks and feel a round of prototypes. A settled plan ends with a Before and After page.
- Before changing something, reproduce how it behaves now, and read the git history and the PRs that led to it. If my request goes against an earlier decision, ask me: it may be outdated, or there for a reason.
- Fix the cause, everywhere it shows.
- Speed and size: measure before and after, aim for 2–10×.
- Use what you built yourself before I see it, at the most common screen sizes, beside the approved picture.
- Keep stacks of PRs small, and put small changes together in one PR.
- Before 🟢: one review by an advisor, a blind walk (`verify` skill) for screens, and one re-check of the fixes. More rounds only for access, data loss and migrations. You judge the findings.

## Agents

- Before starting one, or several together, run `quota` once and use the subscription it names. Fireworks needs no check. If all are used up, wait for the next reset.
- Advisors and hard work: Claude Opus 5.6, Gemini 4 Neon or GPT-6.3 Astra, all equally good. An advisor is a fresh agent, from another family than yours if there is quota.
- What must be fast and may be partly wrong (finding, counting, running commands): Fireworks Nexus (`fireworks-nexus`, `auto[1m]`). It never reasons, judges or reviews.
- Long repetitive work and small clear tasks that must be right: Claude Sonnet. What must notice a mistake goes to an advisor.
- No other models, no fast mode.
