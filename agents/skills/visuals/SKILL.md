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

Start design exploration with the user's examples and relevant production screens or flows from Mobbin on the target platform. Discover Mobbin’s `search_screens` and `search_flows` tools even when deferred. Inspect the images. Look for what makes the task easy, then prototype with the product’s own data. Credit references shown. If Mobbin is unavailable, say so and use available examples. Never present an invented reference as observed.

- Make the important difference visible at a glance. Use meaningful colour, real marks, thumbnails and recognizable symbols. Pair state colours with another cue. Green means healthy, amber needs attention, red failed, blue in progress or new and grey inactive.
- Prefer one flat canvas, native controls, clear hierarchy, consistent spacing and a prominent primary action. Cut text, chrome and controls that do no useful work. Use space for content. Check contrast and fit on the actual device.
- Prefer recognizable row icons, hairlines between groups, equal heights for peers, three type weights, concentric radii and primary actions in the header or toolbar.
- When the direction is open, compare genuinely different designs on the same task and data. Challenge the favourite against the examples. Discard weak variants. A single clear solution needs no forced alternative.

## Handoff

For an approved visual handoff, use the [accepted frames](references/duo.md#accepted-frames) alone. Inspect every PNG against the final choice for state, scale, legibility and privacy. Send the remaining brief and images together to the main thread via `t3_attachment_prepare_upload`, the returned upload URL and `t3_thread_send_attachments`. Verify the destination and delivery before retrying an ambiguous send. Keep prototype code, page links, comparison marks, current and rejected screens out of the message. If the accepted image cannot be recovered or delivered, flag the gap instead of silently substituting prose.

## Visual plans and comparisons

Use the worktree’s [Duo builder](references/build.py) for comparisons, variants, journeys and video proof in chat. [Patterns and input](references/duo.md). The template’s chrome, meaning headings, captions, hairlines, crop borders and controls, uses T3’s theme variables only. Inside a crop a mock may use its own app’s theme, dark unless evaluating light mode. Preserve the appearance of genuine captures.

- Lead with the result. Match data, task, scale and viewport. After and Before always sit side by side, After first, scaled to fit. Never stack them or scroll them sideways. A new flow needs just its result or a short journey. Show the states needed to decide at a glance. Use working interactions only to evaluate interaction itself.
- Variants share one snap rail at one height. A journey runs top to bottom with one column per variant and every step the same height. Video proof is two local clips side by side, each resting on a poster of its end state, with one Play both control in the heading.
- Mocks show the real app UI at a legible scale. Crop to the region that changed and draw it at the narrowest width that holds it. A column of a pair is about 170px wide in the folded Duo reply and 350px on desktop.
- The builder numbers each section in the thread’s sequence and restarts variant letters in each section. Never repeat the section number by the letter. No pinned reference, switch buttons, filters, tabs, answer forms or autoplay in the presentation.
- Mark every change with a dashed outline on the element itself. Green added, amber changed, red removed, blue only for the tap target. Leave the dashes room. A mark without room, such as one around a whole region, turns inward so that no crop clips it. Combine color with a familiar symbol, position or a short label. Label mockups in the heading. Chat visuals show no provenance text.
- For a real tie give alternatives equal polish and the same states. For blind comparisons shuffle once before building and retain the mapping privately. Reuse the last design and vary only the disputed detail.
- Preview with html_preview at 360 and 637, the folded and open Duo reply, and at 382, 430, 640 and 728. Inspect the last item in each rail. Fix console warnings, clipped content and misalignment. Pass the contentHeight to html_render. T3 samples the height at 320, 375, 430, 520, 640, 728, 860, 1000 and 1144 and reserves the taller adjacent sample, so place breakpoints only at those widths.

## Blind UI walk

Before building, define the user’s goal and an observable failure. On the finished head (stack top only), give the independent walker only the goal, approved design if any, required platforms and isolated access to identified builds (base and head, head only for new flows). No click path, diff, PR, prior evidence or implementer claims.

Walker: stay out of source and reports. Confirm the running build. Start at the normal entry point, complete the task, leave and return. Compare the running result with the approved frames on the same data. Inspect the whole screen and the interaction at normal speed. Interrupt and recover. Use the repo’s viewports, an isolated production copy and hostile data: empty, one, many, long values, failed reads, least privilege.

- **Web:** keyboard and pointer, resize mid-task. In an authorized browser session use `auditPage()` from `node references/run.js audit`.

Link fresh captures to the build and flag gaps. The lead inspects them against the goal. Missing, stale or ambiguous proof blocks readiness. After fixes, independently replay affected paths only.

## Evidence

Publish inspected real-build proof on the relevant PR/MR. For visual changes, match screenshots by task, data, viewport and crop. Identify builds there and nowhere else: provenance belongs on the PR/MR, never in a chat visual. Mark changed controls. Show After first and Before last, or just the result for a new flow. For interaction changes include both screenshots and video through the result, even for a single click. Synchronize comparisons in fixed full viewports without zooms or pans.

Reopen the rendered body. Check that screenshots load and match the builds and play every hosted video through the outcome. A local file, upload receipt or link alone proves none of this. Flag missing proof without repeating published evidence in chat.

## Recording

Use safe data. Inspect the whole capture for private information. Use a permitted uploader on the review host only. Never substitute local paths.

- **Web:** for each recording, match the running entry to its local artifact or commit. Pass the bundle from `node references/run.js journey <artifact-or-commit>` plus `play([...steps])`. Give each step a safe `label`; use `see` for the expected change on dynamic pages. Mark changes with `add`, `chg` and `del` selectors. See [step syntax](references/journey-step.js).
- **Cut:** use this worktree’s references path. Write `{out, before: {video, startedAt, result}, after: {…}}` and run `node references/run.js cut <file.json>`. The cut puts After on the left and prints full commit IDs or SHA-256 digests for the PR/MR’s provenance line. Omit `before` for head only. For stills and clip posters: `node references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`.
- **Chat:** show the two recordings as [clips](references/duo.md) side by side, each with a poster cropped from its end state. Match start, duration and viewport. Play both before sharing.
