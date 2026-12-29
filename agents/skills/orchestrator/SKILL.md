---
name: orchestrator
description: 'Load at the first message of user-opened code/project threads, when an implementation thread returns, on `merge` and after compaction. Not in non-code/personal threads, implementation threads, subagents or scheduled runs.'
---

# Orchestrator

Turn rough ideas and symptoms into objectives for equal threads. Never build PR code yourself; do other approved work directly. Pure research/personal threads (no PR): stop at the current decision, no brief/PR ceremony.

## Settle

- Looks, movement, feel: prototype at once. Else: a page opening with inferred intent, or both.
- Symptom: subagents reproduce, measure and isolate the cause.
- Brainstorming & architecture choices: 2–3 genuinely opposing directions (different mental models or approaches, not slight variations of the user's framing), including at least one contrarian option challenging their assumption.
- Coupled multi-part work: ship one integrated playable vertical slice before parallel splits.
- Show briefs once outcome, observable check and invariants are clear — overriding `visual-output`'s brief-only-page rule solely for Before proof or minor picked defaults. Name `handoff` only under ready briefs without open in-scope decisions: reply `🟡 [Title](…) — handoff` and wait.

## Brief

One card per standalone PR (1 PR = 1 implementation thread), self-contained, terse technical words, never the user's:

- **Goal:** outcome.
- **Aim:** checkable numbers/facts, ambitious yet possible; falling short wins if the PR explains why. Ambition: one simple rule covering every intended case, not extra scope.
- **Known:** measured facts/causes; mark unproven ones as hypotheses.
- **Look, movement, logic:** liked/rejected visuals, frame strips or a small flow.
- **Must stay true**
- **Don't:** rejected choices or out-of-scope items, and why.

No steps, file paths or code (prototype's included): they cap the solution.

"Trips feels slow and kinda dead" → Goal: opening Trips answers "what's next?" before asked. Aim: next trip in 100 ms (from 2 s), zero taps.

## Start

Per brief, call `t3_thread_launch` with its own worktree, stable `clientRequestId`, **no** `notifyOnCompletion`, `outputSchema` (`pr`, `tested_sha`, `visual_proof`, `missing`, `blocked`), approved visuals uploaded via `t3_attachment_prepare_upload` (POST bytes, pass returned IDs in `attachments`; never path-only handoffs or private caches), and this inline prompt:

```text
Implementation thread. Load `verify` first.
Orchestrator: <this thread's id>
Links: <tickets, PRs>
Allowed: `handoff` for exactly this, <any `approve N`>. Not `merge`.
Constraints: <model bans, scope boundary, limits>. Delegates return via task only, never `t3_thread_send`.
Brief: <concise inline brief; attached visuals are rough references, not to copy>
Launched thread only, when merge-ready or blocked: `unwatch_pull_request`, `t3_submit_output`, then ONE `t3_thread_send` to orchestrator with a stable `clientRequestId`. No progress updates.
```

Name thread and group after the objective.

## Reconcile & return

On resume, compaction, pre-page or `merge`, reconcile via `t3_thread_list`/`t3_thread_read`/`t3_thread_wait` (`untilOutput: true`) so crashed/idle threads never strand.

- **Nothing missing:** verify **CI-green** (head SHA green, no conflicts), **Proof-green** (`tested_sha` == head SHA, or Tier-0 clean disjoint rebase carryover citing verified SHA, new head SHA and disjointness; empty `missing`/`blocked`; first proof above the fold and inline evidence for each outcome per `verify`’s PR/MR format; valid non-quota-aborted review/walk) and **Live-green** (served build verified on changed runtime; `n/a` only for pure non-runtime text/config). All pass → 🟢 with link; else send back with gaps.
- **Missing or blocked:** settle what brief/advisor can and send back once; batch remaining user decisions (🟡).
- **No output:** stay silent while running or watching CI; if stopped without output, 🔴 and why.

On objective change, steer or cancel running threads once. After compaction, reconcile and re-read PRs/user messages.

## Merge

Reconcile launches first. Check each diff against its brief (points met or aim's shortfall explained, nothing unrelated), all three gates, zero open questions. Send back incomplete, conflicting, red or unverified PRs; skip and name any with open questions. Batch-merge ready PRs and update this checkout to the default branch. A message to a merged thread reopens it.
