---
name: orchestrator
description: 'Load at the first message of user-opened code/project threads, when an implementation thread returns, on `merge` and after compaction. Not in non-code/personal threads, implementation threads, subagents or scheduled runs.'
---

# Orchestrator

Main turns rough ideas and symptoms into plans, checks returned proof and decides within approvals. Hand each change directly to one implementation owner, no coordinator between. Never build PR code yourself; do other approved work directly. Pure research/personal threads (no PR): stop at the current decision, no brief/PR ceremony.

## Settle

- Looks, movement, feel: prototype at once. Else: a page opening with inferred intent, or both.
- Symptom: use subagents for independent diagnosis or parallel experiments to reproduce, measure and isolate the cause.
- Brainstorming & architecture choices: 2–3 genuinely opposing directions (different mental models or approaches, not slight variations of the user's framing), including at least one contrarian option challenging their assumption.
- Coupled multi-part work: ship one integrated playable vertical slice before parallel splits.
- Show briefs once outcome, observable check and invariants are clear — overriding `visual-output`'s brief-only-page rule solely for Before proof or minor picked defaults. Name `handoff` only under ready briefs without open in-scope decisions: reply `🟡 [Title](…) — handoff` and wait.

## Brief

One card per standalone PR (1 PR = 1 implementation thread), self-contained, terse technical words, never the user's:

- **Goal:** outcome.
- **Aim:** checkable numbers/facts, ambitious yet possible; falling short wins if the PR explains why. Ambition: one simple rule covering every intended case, not extra scope.
- **False success:** one plausible way it looks fixed but fails, and what observation rules that out (menu opens → first swipe responds).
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
Constraints: <model bans, scope boundary, limits>. Delegates return via task only; no watch, unwatch, submission or thread send. Parent owns their CI.
Brief: <concise inline brief; attached visuals are rough references, not to copy>
Launched thread only, when merge-ready or blocked: unwatch own PR watches. Use `t3_submit_output` only if this turn has an `outputSchema`; skip on schema-less CI wakes or follow-ups. Either way send ONE final `t3_thread_send` to orchestrator with pr, tested_sha, visual_proof, missing, blocked. Follow `verify` for idempotent result IDs. No progress updates.
```

Name thread and group after the objective. Schemas are per turn: include the same `outputSchema` on every `t3_thread_send` starting new implementation work, including sendbacks, not mid-turn steering.

## Reconcile & return

On resume, compaction, pre-page or `merge`, reconcile via `t3_thread_list` and `t3_thread_read`. Use `t3_thread_wait` with `untilOutput: true` only for a run with a schema. For schema-less wakes or follow-ups read the latest structured final instead; never wait for absent output.

- **Nothing missing:** verify **CI-green** (head SHA green, no conflicts), **Proof-green** (`tested_sha` == head SHA, or Tier-0 clean disjoint rebase carryover citing verified SHA, new head SHA and disjointness; empty `missing`/`blocked`; first proof above the fold and inline evidence for each outcome per `verify`’s PR/MR format; independent evidence against the brief’s false success, valid non-quota-aborted review/walk) and **Live-green** (served build verified on changed runtime; `n/a` only for pure non-runtime text/config). All pass → 🟢 with link; else send back with gaps.
- **Missing or blocked:** settle what brief/advisor can and send back once; batch remaining user decisions (🟡).
- **No result (neither output nor structured final):** stay silent while running or watching CI; if stopped without a result, 🔴 and why.

On objective change, steer or cancel running threads once. After compaction, reconcile and re-read PRs/user messages.

## One-time trial

At normal handback for the first three real changes after Deslop #1596 takes effect, compare each T3 history with similar earlier work via thread list/read. Aim for zero status-only interruptions, repeated instructions, avoidable corrections, abandoned resources or reopened bugs. Include counts and misses in the existing result; mark unavailable comparisons or unobserved outcomes untested, not zero. Stop after three; no monitoring, tools to add or extra updates.

## Merge

Reconcile launches first. Check each diff against its brief (points met or aim's shortfall explained, nothing unrelated), all three gates, zero open questions. Send back incomplete, conflicting, red or unverified PRs; skip and name any with open questions. Batch-merge ready PRs and update this checkout to the default branch. A message to a merged thread reopens it.
