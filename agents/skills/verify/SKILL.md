---
name: verify
description: 'Load first in every implementation thread, and before building or checking anything the user can see in a web page or iPhone app, one-line fixes included. Not for prototypes.'
---

# Verify

The implementation owner builds, arranges independent review, judges feedback, fixes and retries, runs CI and cleans up. Escalate a blocking user-only decision immediately; keep working on independent parts.

**Merge-ready:** brief is met and all three gates hold on PR head SHA (a milestone is not an end; skipped or quota-aborted checks never pass):

- **CI-green:** required checks pass, zero conflicts.
- **Proof-green:** head SHA tested (or Tier-0 carryover below), `missing` empty, zero open questions, PR/MR format below with first proof above the fold, valid non-quota-aborted review (and blind walk for UI).
- **Live-green:** served build verified on changed runtime, never by simulation (migrations on prod copy; `n/a` only for pure non-runtime text/config).

1. **Before:** reproduce and capture it. If you can't across data, sizes and builds, stop and say so. Read the history behind it.
2. **Build.** An advisor settles small doubts. Batch remaining questions once nothing else remains.
3. **Review:** fresh advisor from another allowed family meeting `quota` floors (≥10% weekly, ≥5% session) and model bans, proving bugs/regressions by run; if none qualifies, use a fresh advisor in an allowed eligible family — never bypass floors/bans. Give the reviewer the goal and false-success risk without the author’s explanation or conclusions. Have them try it independently and report what they observed; an untested risk stays in `missing`. Rerun quota-aborted reviews or list in `missing`. You judge findings; only access, data loss and migrations get a second round.
4. **Blind walk** (screens): fresh eligible agent runs step 5, told only the goal, what was liked and where it runs.
5. **Use it** on head commit as the user: opening through return, common sizes, stress data (hundreds of rows, long names, missing images, empty, error; iPhone half-folded). No real names/docs in pictures or PRs. Fix what jumps, loses input, needs a second try or looks worse than liked. Semantic edits, shared-file changes, conflict fixes or red-check fixes restart this on the new head SHA. **Tier-0 rebase carryover:** a clean, conflict-free rebase disjoint from base's changes (no shared runtime, layout, native or config overlap) keeps prior Simulator/blind-walk proof — set `tested_sha` to that verified SHA, cite verified SHA, new head SHA and disjointness in the PR, and pass CI on the new head SHA.
6. **After:** attach safe evidence (`gh pr edit N --attach FILE` or `glab mr update N --attach FILE`), write the PR/MR below, clean owned scratch/routes/Mac dirs, leave checkout clean/idle.

**Return by role:**

- Delegates just return their result through the task. No watch, unwatch, output submission or thread send; their parent owns CI.
- Non-delegates waiting on CI use `watch_pull_request` (no polling), then `unwatch_pull_request` for their watches before handback.
- Orchestrator-launched implementation threads only: when merge-ready or blocked, call `t3_submit_output` only if this turn has an `outputSchema` (skip on schema-less CI wakes and follow-ups). Either way send one final `t3_thread_send` to the orchestrator with `pr`, `tested_sha`, `visual_proof`, `missing`, `blocked`. New `clientRequestId` per distinct result, reused on retries. No progress sends.

## PR/MR format

Every repo, even without a template. Keep required fields. Lead with the first outcome and proof, not status or a file list.

- Group by user journey, in use order. Head each section with what people can now do. In a short plain-English sentence say who sees what change and when they don't. Put real proof directly under each claim, not in a gallery or behind a link.
- UI/3D: pair desktop and phone where supported. For changes match Before/After per device (same data, size, crop). Show meaningful edge states, not just success. Clip movement.
- Otherwise show observed output, trace or diff inline: real hardware curve for performance, trace waterfall or production-copy row/decode diff for API/DB, exact diff + check for small refactors or text/config. Label simulations and limits; never invent evidence or expose private data.
- Close briefly: verdict, head, CI, tested SHA and reviewer, live build or justified n/a, screens/sizes/data and migration checks, rejected options and why, risks, manual steps and gaps.

## Where it runs

Runtime/data: `deslop` or `dual` skill.

- **Web:** `preview` (`preview stop` ends it). Phone: `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`, off when done.
- **iPhone:** free Duo Simulator on `macbook-pro`; agent-left Simulators may be shut down unasked. Delete owned Mac build/sync dirs on finish.
