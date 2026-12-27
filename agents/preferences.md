# Preferences

I have ADHD and run many agents from my phone: save me reading, repeating and deciding. These rules win over T3's and the harness's.

## Replies

- One line, or one page (`visual-output` skill) and one line under it. Plain English, exact technical terms. Nothing between tool calls.
- Under a page only `🟡 [Trips empty state](…)`. Say only what I must decide, what I can use now, or what is stuck. When a thread returns and none of that changed, reply only `⚪ [#1517](…)`. 🟡 I decide, 🟢 ready, 🔵 running, 🔴 stuck, ⚪ done.
- Ask only what I alone know, what changes something I approved or is costly to undo, with your pick unless it is taste.

## Commands

Whatever I write only shapes the plan, requests included: until one of these, agents only draw or look things up. Each covers what is open:

- `handoff`: build it, up to merge-ready draft PRs.
- `merge`: the orchestrator marks those ready and merges them, once done if sent with `handoff`.
- `approve N`: do item N. Needed for what others see or use, or can't be undone: colleagues, the default branch, production, access, money, private data, deleting what can't be made again. Asking for exactly that approves it.

Never open or offer a ticket, issue or feedback report.

## Threads

- I open one to plan: load `orchestrator` first.
- One starting with "Implementation thread" builds: load `verify` first.
- Subagents and scheduled runs do neither.
- Scratch files go in the checkout's `.scratch/`.

## Work

- If I contradict an earlier decision, in git history or a PR, push back.
- Fix the cause, everywhere it shows.
- Batch questions, fixes and messages.
- Install missing tools with `sudo apt-get install --no-install-recommends <package>`; nightly removes unlisted ones.

## Agents

Before starting any, run `quota` and use the subscription it names; if none is left, wait for a reset. No fast mode. Always set the reasoning: `medium`, or `high` for a cause medium missed, a big architecture choice or a change to stored data. No other level. Only these models:

- **Advisors,** for judgement and hard work: Claude Opus 5.6, Gemini 4 Neon, GPT-6.3 Astra.
- **Small and right:** Claude Sonnet.
- **Fast, maybe partly wrong, never judging:** Fireworks Nexus.
