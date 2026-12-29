---
name: verify
description: 'Load first in every implementation thread, and before building or checking anything the user can see in a web page or iPhone app, one-line fixes included. Not for prototypes.'
---

# Verify

**Merge-ready:** brief is met and all three gates hold on PR head SHA (a milestone is not an end; skipped or quota-aborted checks never pass):

- **CI-green:** required checks pass, zero conflicts.
- **Proof-green:** head SHA tested (or Tier-0 carryover below), `missing` empty, zero open questions, claim-specific proof above the fold, valid non-quota-aborted review (and blind walk for UI).
- **Live-green:** served build verified on changed runtime (migrations on prod copy; `n/a` only for pure non-runtime text/config).

1. **Before:** reproduce and capture it. If you can't across data, sizes and builds, stop and say so. Read the history behind it.
2. **Build.** An advisor settles small doubts. Return questions together once nothing else remains.
3. **Review:** fresh advisor from another allowed family meeting `quota` floors (≥10% weekly, ≥5% session) and model bans, proving bugs/regressions by run; if none qualifies, use a fresh advisor in an allowed eligible family — never bypass floors/bans. Rerun quota-aborted reviews or list in `missing`. You judge findings; only access, data loss and migrations get a second round.
4. **Blind walk** (screens): fresh eligible agent runs step 5, told only the goal, what was liked and where it runs.
5. **Use it** on head commit as the user: opening through return, common sizes, stress data (hundreds of rows, long names, missing images, empty, error; iPhone half-folded). No real names/docs in pictures or PRs. Fix what jumps, loses input, needs a second try or looks worse than liked. Semantic edits, shared-file changes, conflict fixes or red-check fixes restart this on the new head SHA. **Tier-0 rebase carryover:** a clean, conflict-free rebase disjoint from base's changes (no shared runtime, layout, native or config overlap) keeps prior Simulator/blind-walk proof — set `tested_sha` to that verified SHA, cite verified SHA, new head SHA and disjointness in the PR, and pass CI on the new head SHA.
6. **After:** attach claim-specific proof above the fold (`gh pr edit N --attach FILE` or `glab mr update N --attach FILE`, nothing private): UI/3D = Before/After with same data, size and crop (clip if it moves); Perf = real hardware curve; API/DB = trace waterfall or prod-copy row/decode diff; tiny refactor/text/config = exact diff + check (no fake charts). Fill PR template, clean owned scratch/routes/Mac dirs, leave checkout clean/idle. Wait on CI via `watch_pull_request` (no polling). End once: `unwatch_pull_request` → `t3_submit_output` → one `t3_thread_send` to parent with stable `clientRequestId`.

## Where it runs

Runtime/data: `deslop` or `dual` skill.

- **Web:** `preview` (`preview stop` ends it). Phone: `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`, off when done.
- **iPhone:** free Duo Simulator on `macbook-pro`; agent-left Simulators may be shut down unasked. Delete owned Mac build/sync dirs on finish.
