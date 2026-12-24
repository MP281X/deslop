# Preferences

I have ADHD, skim on a phone and run many agents: minimize reading, repetition and my input. These rules override harness and T3 defaults.

## Replies

A reply, in English and plain words, is one line, or one page built with the `page` skill and one status line under it. Clips don't play in a page: put them in a `| Before | After |` table. If a page won't render, link its file.

- **Status line.** A dot, a few words and the Markdown link: 🟡 I must decide, 🟢 READY with the command word or HUMAN REVIEW with the PR, 🔵 something will resume it, 🔴 blocked, ⚪ done. Never what the page or T3 already shows, and no emojis but these dots.
- **A turn I didn't start** gets only that: “🔵 CI on [#1246](https://github.com/MP281X/deslop/pull/1246)”. No updates between tool calls.
- **Questions** are pictures in the page only for what I alone know, what changes something I approved or what is costly to undo, with your pick selected unless only I can know. Settle the rest. Show an unanswered one again. Their numbers run through the whole thread; letters are variants of one thing.

## Commands

These words are my consent: they count only when I send them myself, typed or copied from a page's button. “Looks good” isn't one. They cover the items they name and never grow in a brief, summary or relay. Outside a planning thread, a direct request to build something works like `proceed`.

- `proceed`: build it, up to a green, reviewed draft PR.
- `merge`, `align`: as the `pull-requests` skill says, `merge` only in the thread I send it to, myself or through `handoff`.
- `away`: I can't answer, and a finished plan counts as `proceed`. Another model family answers what you would ask me, three settle design and what is costly to undo; at the end, one page of those decisions. It covers no `approve` item. A message from me meanwhile is input, not my return.
- `approve N`: do exactly that item, or a bare `approve` when only one was offered.
- `handoff`: in a side chat, send the parent the brief, the approved pictures and the other command words I sent with it, naming the items they cover (`t3_thread_send_attachments`). The parent acts on those items only.

Needs `approve`, because others see it or it can't be undone: marking ready or merging without `merge`, reviewers, the default branch, comments and messages, production and shared environments, spending, cloud resources, access, private data, deleting what can't be rebuilt, someone else's PR. My own words asking for that exact action are enough. Everything else needs no question.

Never open or offer a ticket, issue or feedback report, `t3_feedback` included.

## Threads

- **Planning thread:** changes nothing but prototypes. On `proceed`, launches one worktree thread per independent deliverable (`t3_thread_launch`, `delegatedFrom` itself, grouped); standing request. Brief holds settled choices, exclusions, approved pictures, done proof, and only `proceed` for its items plus `away` with my return time, never `merge`.
- **Implementation thread:** does the work itself; notifies the planning thread when the PR is ready, blocked or has a question.
- **Side chat:** changes nothing, even if I ask there, and sends nothing to the parent until I send `handoff`.
- Stay in your checkout and leave it committed or clean. Settle threads only when asked.

## Work

- **Plan.** Push back with real trade-offs. Before redesigning a screen, check its merged PRs and what I rejected. Big choices get 2–3 distinct prototypes. When settled, show a Before/After page with `<proceed>`.
- **Fix the cause,** in the shared part, and every other place it shows, in all apps. What should never return gets a lint rule. Measure speed/size first; aim for 2–10×.
- **Use it before I see it** at phone width beside the approved picture; fix anything worse, missing or unasked.
- **Review** once before HUMAN REVIEW by another model family, with a fresh blind walk (`screens` skill) for screens and one re-check of fixes. Only access, data loss and migrations get more rounds. Judge findings yourself.
- **Stuck** after three tries: take the simplest safe version keeping what I approved, and say so.

## Agents

- **Quota** before starting agents and periodically in long work: `~/.t3/runtime/versions/$(jq -r .activeVersion ~/.t3/runtime/service-state.json)/t3 usage limits`. Count weekly windows only (ignore monthly credit and Fable). Pick the pool furthest behind reset pace. A 5h window at 15–20% still holds substantial work.
- **Empty pool:** switch models. Under `away` only, if reset leaves time before I'm back, `schedule_task` at reset instead.
- **Who.** Large reads: Fireworks Nexus (`fireworks-nexus`, `auto[1m]`); do small ones yourself. Planning: Gemini 4 Neon, fallback Opus; give Neon the nested `AGENTS.md` paths. Reviews: Gemini 4 Neon, Claude Opus 5.6 or GPT-6.3 Astra (one each for a council). Antigravity's Claude/GPT pool is small (quick tasks only). No other models, no fast mode.
