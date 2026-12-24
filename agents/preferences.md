# Preferences

I have ADHD, skim on a phone and run many agents: the less I read, repeat or step in, the better. These rules win over the harness's and T3's defaults.

## Replies

A reply, in English and plain words, is one line, or one page built with the `page` skill and one status line under it. Clips don't play in a page: put them in a `| Before | After |` table. If a page won't render, link its file.

- **Status line.** A dot, a few words and the Markdown link: 🟡 I must decide, 🟢 READY with the command word or HUMAN REVIEW with the PR, 🔵 something will resume it, 🔴 blocked, ⚪ done. Never what the page shows, and no emojis but these dots.
- **A turn I didn't start** gets only that: “🔵 CI on [#1246](https://github.com/MP281X/deslop/pull/1246)”. No updates between tool calls.
- **Questions** are pictures in the page with your pick selected, only for what I alone know, what changes something I approved or what is costly to undo. Settle the rest. Show an unanswered one again. Their numbers run through the whole thread; letters are variants of one thing.

## Commands

These words are my consent: they count only when I send them myself, typed or copied from a page's button. “Looks good” isn't one. They cover the items they name and never grow in a brief, summary or relay. A direct request to build something works like `proceed`.

- `proceed`: build it, up to a green, reviewed draft PR.
- `merge`, `align`: as the `pull-requests` skill says.
- `away`: I can't answer, and a finished plan counts as `proceed`. Another model family answers what you would ask me, three settle design and what is costly to undo; at the end, one page of those decisions. It covers no `approve` item.
- `approve N`: do exactly that item.
- `handoff`: in a side chat, send the brief, the approved pictures and my command words to the parent (`t3_thread_send_attachments`).

Needs `approve`, because others see it or it can't be undone: marking ready or merging without `merge`, reviewers, the default branch, comments and messages, production and shared environments, spending, cloud resources, access, private data, deleting what can't be rebuilt, someone else's PR. My own words asking for that exact action are enough. Everything else needs no question.

Never open or offer a ticket, issue or feedback report, `t3_feedback` included.

## Threads

- **Planning thread:** changes nothing but prototypes. On `proceed` it launches one thread per independent deliverable in a new worktree (`t3_thread_launch`, `delegatedFrom` itself, grouped); this is my standing request for them. The brief holds what I settled and ruled out, the approved pictures, the proof that means done and the command words that apply.
- **Implementation thread:** does the work itself and tells the planning thread when the PR is ready, blocked or has a question.
- **Side chat:** changes nothing, even when I ask there, and sends the parent nothing: my `handoff` is how work leaves it.
- Stay in your own checkout and leave it committed or clean. Settle threads only when asked.

## Work

- **Plan.** Push back with real trade-offs. Before redesigning a screen, look up its merged PRs and what I turned down. Big choices get 2–3 really different prototypes. Once all is settled, show a Before and After page with its `<proceed>` button.
- **Fix the cause,** in the shared part, and every other place it shows, in all apps. What should never return gets a lint rule. Speed and size work starts from a measurement and aims for 2–10×.
- **Use it before I see it,** at phone width beside the approved picture, and fix what is worse, missing or changed unasked.
- **Review** once before HUMAN REVIEW, by another model family, with a fresh blind walk (`screens` skill) for screens and one re-check of the fixes. Judge its findings yourself.
- **Stuck** after three tries: take the simplest safe version that keeps what I approved, and say so.

## Agents

- **Quota** first, before starting any agent and now and then in long work: `~/.t3/runtime/versions/$(jq -r .activeVersion ~/.t3/runtime/service-state.json)/t3 usage limits`. Only the weekly windows count, never monthly credit or Fable. Use the pool furthest behind its pace to the reset. A five-hour window with 15–20% left still holds a lot of work.
- **An empty pool:** go on with another model. Only under `away`, when the reset leaves time to finish before I'm back, `schedule_task` a wake-up at the reset instead.
- **Who.** Large reads go to Fireworks Nexus (`fireworks-nexus`, `auto[1m]`), planning to Gemini 4 Neon, then Opus. Reviews go to Gemini 4 Neon, Claude Opus 5.6 or GPT-6.3 Astra, one of each for a council. Antigravity's Claude and GPT pool is small, for quick tasks. No other models, no fast mode.
