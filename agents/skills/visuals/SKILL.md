---
name: visuals
description: 'UI design, Mobbin references, prototypes, approved screenshots for handoff, visual comparisons, blind walks and evidence.'
---

# Visuals

## Show the decision

Use the smallest example from the user's work that makes the decision clear. Keep a short answer in chat when a visual would only decorate it. Keep the deciding evidence visible without opening controls.

- **Code.** Show the proposed edit and current code in copyable blocks. Include the call site when judging an abstraction.
- **Behavior.** Show the trigger and result. For “has this happened?”, link the actual change or say you found none. Distinguish simulations and risks from observed failures.
- **Measurements.** Compare the same input under the same conditions. Give units and any limitation that changes the conclusion. For web speed, keep the old builds with `node agents/skills/visuals/references/vitals.js --keep <dir>`, build the change, then run `node agents/skills/visuals/references/vitals.js --before <dir> [--viewport 382x678]`: it alternates both builds on each app's [journey](references/vitals-journeys.js) and prints INP, CLS and time to result at p75.
- **UI.** Use a compact HTML prototype for a proposal and real captures for implementation proof.

## Design

Before showing a proposal, try to answer the user's question from it without narration. Use realistic volume, repeated names and sparse or failed data. Check what the underlying data can actually distinguish. If the example hides the hard case, revise it. Remove each label, control or graphic whose absence changes no decision. Preserve accessible equivalents.

Start design exploration with the user's examples and relevant production screens or flows from Mobbin on the target platform. Discover Mobbin’s `search_screens` and `search_flows` tools even when deferred. Inspect the images. Look for what makes the task easy, then prototype with the product’s own data. Credit references shown. If Mobbin is unavailable, say so and use available examples. Never present an invented reference as observed.

- Make the important difference visible at a glance. Use meaningful colour, real marks, thumbnails and recognizable symbols. Pair state colours with another cue. Green means healthy, amber needs attention, red failed and grey inactive. In progress and new take the text colour, new as the one filled mark. Nothing in a product is blue.
- Prefer one flat canvas, native controls, clear hierarchy, consistent spacing and a prominent primary action. Cut text, chrome and controls that do no useful work. Use space for content. Check contrast and fit on the actual device.
- Prefer recognizable row icons, hairlines between groups, equal heights for peers, three type weights, concentric radii and primary actions in the header or toolbar.
- Every design question shows 2–3 genuinely different variants on the same task and data, with your pick. Challenge the pick against the examples and replace weak variants rather than padding them.

## Handoff

For an approved visual handoff, use the [accepted frames](references/duo.md#accepted-frames) alone. Inspect every PNG against the final choice for state, scale, legibility and privacy. Send the remaining brief and images together to the main thread via `t3_attachment_prepare_upload`, the returned upload URL and `t3_thread_send_attachments`. Verify the destination and delivery before retrying an ambiguous send. Keep prototype code, page links, comparison marks, current and rejected screens out of the message. If the accepted image cannot be recovered or delivered, flag the gap instead of silently substituting prose.

## Visual plans and comparisons

Build every prototype, comparison, journey and video proof with the worktree’s [Duo template](references/duo.md). Keep the deciding evidence visible.

## Blind UI walk

Before building, define the user’s goal and an observable failure. On the finished head (stack top only), give the independent walker only the goal, approved design if any, required platforms and isolated access to identified builds (base and head, head only for new flows). No click path, diff, PR, prior evidence or implementer claims.

Walker: stay out of source and reports. Confirm the running build. Start at the normal entry point, complete the task, leave and return. Compare the running result with the approved frames on the same data. Inspect the whole screen and the interaction at normal speed. Interrupt and recover. Use the repo’s viewports, an isolated production copy and hostile data: empty, one, many, long values, failed reads, least privilege.

- **Web:** keyboard and pointer, resize mid-task. In an authorized browser session use `auditPage()` from `node references/run.js audit`.

Ask what the walker could identify or accomplish unaided and what evidence led there. Opening a control proves only that it opens. Link fresh captures to the build and flag gaps. The lead checks the result against the goal and compares it with the accepted frame at matching scale, state and density. Check hierarchy, visible rows, labels, interaction and contrast. Fix unexplained drift. If the reference itself fails the task, flag the conflict and resolve it against the user's latest direction. Missing, stale or ambiguous proof blocks readiness. After fixes, independently replay affected paths only.

## Evidence

Publish inspected real-build proof on the relevant PR/MR. Verify the journey at every viewport required by the repo. For visual changes, match screenshots by task, data, viewport and crop. Identify builds there and nowhere else: provenance belongs on the PR/MR, never in a chat visual. Mark changed controls. Show After first and Before last, or just the result for a new flow. For interaction changes include both screenshots and video through the result, even for a single click. Synchronize comparisons in fixed full viewports without zooms or pans.

Flag missing proof.

### Recording

Use safe data. Inspect the whole capture for private information. Use the [worker publishing commands](../worker/SKILL.md#screenshots-and-video) for hosted proof.

- **Web:** for each recording, match the running entry to its local artifact or commit. Pass the bundle from `node agents/skills/visuals/references/run.js journey <artifact-or-commit>` plus `play([...steps])`. Give each step a safe `label`; use `see` on the action for newly visible text. A separate `see` only checks presence. Mark changes with `add`, `chg` and `del` selectors. See [step syntax](references/journey-step.js).
- **MCP views:** after `vp run build`, `node agents/skills/visuals/references/mcp-views.js <out-dir> [app ...] [--clip <app>/<tool>]` serves every app's views from its built server on scratch data inside a T3-like host, captures each light and dark at 380 and 760 px, and records one view following a live theme and width change. Its report lists any view that drew a failure.
- **Cut:** write `{out, before: {video, startedAt, result}, after: {…}}` and run `node agents/skills/visuals/references/run.js cut <file.json>`. The cut puts After on the left and Before on the right with no text drawn in; caption it “After · Before” in the PR. It prints full commit IDs or SHA-256 digests for the PR/MR’s provenance line. Omit `before` for head only. For stills and clip posters: `node agents/skills/visuals/references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`.
- **Chat:** show the cut as a [clip](references/duo.md) on a poster cropped from its end state, then its steps as numbered rows of stills from the same run. Play it before sharing.
