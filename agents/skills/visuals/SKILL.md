---
name: visuals
description: 'UI design, Mobbin references, prototypes, approved screenshots for handoff, visual comparisons, blind walks and evidence.'
---

# Visuals

## Show the decision

Use the smallest example from the user's work that makes the decision clear. Keep a short answer in chat when a visual would only decorate it. Keep the deciding evidence visible without opening controls.

- **Code.** Show the proposed edit and current code in copyable blocks. Include the call site when judging an abstraction.
- **Behavior.** Show the trigger and result. For “has this happened?”, link the actual change or say you found none. Distinguish simulations and risks from observed failures.
- **Measurements.** Compare the same input under the same conditions. Give units and any limitation that changes the conclusion.
- **UI.** Use a compact HTML prototype for a proposal and real captures for implementation proof.

## Design

Before showing a proposal, try to answer the user's question from it without narration. Use realistic volume, repeated names and sparse or failed data. Check what the underlying data can actually distinguish. If the example hides the hard case, revise it. Remove each label, control or graphic whose absence changes no decision. Preserve accessible equivalents.

Start design exploration with the user's examples and relevant production screens or flows from Mobbin on the target platform. Discover Mobbin’s `search_screens` and `search_flows` tools even when deferred. Inspect the images. Look for what makes the task easy, then prototype with the product’s own data. Credit references shown. If Mobbin is unavailable, say so and use available examples. Never present an invented reference as observed.

- Make the important difference visible at a glance. Use meaningful colour, real marks, thumbnails and recognizable symbols. Pair state colours with another cue. Green means healthy, amber needs attention, red failed, blue in progress or new and grey inactive.
- Prefer one flat canvas, native controls, clear hierarchy, consistent spacing and a prominent primary action. Cut text, chrome and controls that do no useful work. Use space for content. Check contrast and fit on the actual device.
- Prefer recognizable row icons, hairlines between groups, equal heights for peers, three type weights, concentric radii and primary actions in the header or toolbar.
- When the direction is open, compare genuinely different designs on the same task and data. Challenge the favourite against the examples. Discard weak variants. A single clear solution needs no forced alternative.

## Handoff

For an approved visual handoff, use the [accepted frames](references/duo.md#accepted-frames) alone. Inspect every PNG against the final choice for state, scale, legibility and privacy. Send the remaining brief and images together to the main thread via `t3_attachment_prepare_upload`, the returned upload URL and `t3_thread_send_attachments`. Verify the destination and delivery before retrying an ambiguous send. Keep prototype code, page links, comparison marks, current and rejected screens out of the message. If the accepted image cannot be recovered or delivered, flag the gap instead of silently substituting prose.

## Visual plans and comparisons

Use the worktree’s [Duo guide](references/duo.md) for prototypes, comparisons and journeys. Preview at the listed widths before rendering. Keep the deciding evidence visible.

## Blind UI walk

Before building, define the user’s goal and an observable failure. On the finished head (stack top only), give the independent walker only the goal, approved design if any, required platforms and isolated access to identified builds (base and head, head only for new flows). No click path, diff, PR, prior evidence or implementer claims.

Walker: stay out of source and reports. Confirm the running build. Start at the normal entry point, complete the task, leave and return. Compare the running result with the approved frames on the same data. Inspect the whole screen and the interaction at normal speed. Interrupt and recover. Use the repo’s viewports, an isolated production copy and hostile data: empty, one, many, long values, failed reads, least privilege.

- **Web:** keyboard and pointer, resize mid-task. In an authorized browser session use `auditPage()` from `node references/run.js audit`.

Ask what the walker could identify or accomplish unaided and what evidence led there. Opening a control proves only that it opens. Link fresh captures to the build and flag gaps. The lead checks the result against the goal and compares it with the accepted frame at matching scale, state and density. Check hierarchy, visible rows, labels, interaction and contrast. Fix unexplained drift. If the reference itself fails the task, flag the conflict and resolve it against the user's latest direction. Missing, stale or ambiguous proof blocks readiness. After fixes, independently replay affected paths only.

## Evidence

Publish inspected real-build proof on the relevant PR/MR. Verify the journey at every viewport required by the repo. For visual changes, match screenshots by task, data, viewport and crop. Identify builds there and nowhere else: provenance belongs on the PR/MR, never in a chat visual. Mark changed controls. Show After first and Before last, or just the result for a new flow. For interaction changes include both screenshots and video through the result, even for a single click. Synchronize comparisons in fixed full viewports without zooms or pans.

For [recording and cuts](references/recording.md) use the worktree helpers. For standalone or stacked reviews use [upload commands and playback checks](../worker/SKILL.md#screenshots-and-video). Flag missing proof.
