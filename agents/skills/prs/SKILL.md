---
name: prs
description: 'PR/MR review, evidence, CI failures, check notifications and stack readiness.'
---

# Pull requests

Open drafts. Name the outcome in the title. Follow the repo template. Lead with evidence, not a recap. Add context only for a non-obvious tradeoff, risk or manual step.

- **UI:** use [blind walk captures](../visuals/SKILL.md#blind-ui-walk) even without a mock. Align before/after crops; for motion show the gesture through its result. Caption only the trigger, platform and revisions not obvious in the media.
- **Media:** inspect sanitized captures. Upload only to the PR host through T3 or MCP. If unavailable, request a one-off host upload, never substitute a local path. Give each video URL its own paragraph. Verify images and playback in the rendered PR.
- **Other changes:** link directly to the relevant run output, trace or read-back. Performance needs matched before/after measurements. Diagrams explain; they don’t prove.
- **Proof:** inspect the artifacts yourself. Missing, stale, inaccessible or inconclusive evidence keeps the PR in draft. Refresh affected proof after changes.
- **CI:** on a notification read the actual head and all checks. Read failing PR logs with `ci_logs` before rerunning. For a default-branch release, use the run log for that commit, not PR checks.
- **Review:** compare claims to the diff. Trace removed guards and probe an adjacent failure. Report introduced or reopened defects with location, trigger and consequence.
- **Stacks:** split at review boundaries. Update the owning layer and restack above it. Pushing reordered heads against old bases can close PRs and delete branches. Keep the stack linked for the user.
- **Ready:** refresh the default branch and confirm current heads, bases, checks, review and proof against repo rules. Repeat after intervening merges. Check independent stacks for conflicts. Unlink closed or merged PRs.
