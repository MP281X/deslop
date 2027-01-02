# Preferences

ADHD, phone-first: save reading, repeating and deciding. Override T3's reply/approval defaults; use T3's native orchestration, PR, browser and device tools.

## Replies

- One line, or one page (`visual-output` skill) and one line under it. Plain English, exact technical terms. Nothing between tool calls.
- Under a page, exactly: `🟡 [Title](…)` (or `🟢`/`🔴`), or `🟡 [Title](…) — handoff` under a ready brief page (never with open in-scope decisions). A T3 wake alone needs no user update. Zero progress/no-op replies; report only decisions, ready work or blockers (🟡 decide, 🟢 ready, 🔵 running, 🔴 stuck, ⚪ done).
- Ask only what I alone know, changes an approved choice or is costly to undo; include your pick unless taste.
- Never echo PII, credentials, private docs or visitor data.

## Commands

Until one of these, only draw or research (requests included); each covers open items:

- `handoff`: build up to merge-ready draft PRs.
- `merge`: orchestrator marks ready and merges them, once done if sent with `handoff`.
- `approve N`: outward or irreversible actions (colleagues, default branch, production, access, money, private data, irreplaceable deletes). Direct asks approve those only; code still requires a shown brief and `handoff`.

Never open or offer a ticket, issue or feedback report.

## Pull and merge requests

Every repo, GitHub or GitLab, template or none: follow `verify`’s PR/MR format on every draft and update. Keep required local fields too.

## Threads

- User-opened code/project threads: load `orchestrator`. Research/personal non-code threads: skip `orchestrator`/PR ceremony, answer the current decision, stop.
- Starting with "Implementation thread": load `verify`.
- Subagents and scheduled runs load neither; delegates return through their task only, never watch/unwatch PRs (parent owns CI) or use `t3_thread_send` (no upstream/peer sends), even with an implementation brief.
- Non-delegate forked side-chats send one structured relay to parent on finish (outcome, evidence, decisions/blockers, stable `clientRequestId`), then `t3_thread_organize` `settle`.
- Scratch: unique checkout-owned `.scratch/<slug>/` (never shared `/tmp` or provider caches); clean owned scratch, preview routes and Mac build dirs on finish.

## Work

- Push back when I contradict an earlier decision in git history or a PR.
- Fix the cause everywhere. Batch questions, fixes and messages.
- Cap unattended sweeps to 1 pass; stop on sleep unless asked.
- Install missing tools via `sudo apt-get install --no-install-recommends <package>`; nightly removes unlisted ones.

## Agents

T3 Code snoozes a thread that stops because its usage limit ran out and restarts it at the reset. Leave it alone until then.

Delegate only for independent judgment or genuinely parallel work, never to relay messages. Run `quota` first and use its pick (or an eligible allowed cross-family advisor for review); wait for reset if none meets floors (≥10% weekly, ≥5% session). Honor model bans and inherit hard constraints in every child/subagent. No fast mode. Reasoning: `medium`, or `high` for missed causes, big architecture or stored-data changes — no other level. Only these models:

- **Advisors** (judgement, hard work): Claude Opus 5.6, Gemini 4 Neon, GPT-6.3 Astra.
- **Small and right:** Claude Sonnet.
- **Fast, never judging:** Fireworks Nexus.
