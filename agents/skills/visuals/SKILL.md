---
name: visuals
description: 'Code comparisons, measured results, UI design, HTML prototypes, visual plans, blind walks and evidence.'
---

# Visuals

## Show the decision

Use the smallest example from the user's work that makes the decision clear in the thread.

- **Code.** Show the proposed edit and current code in copyable blocks. Include the call site when judging an abstraction.
- **Behavior.** Show the trigger and result. For “has this happened?”, link the actual change or say you found none. Distinguish simulations and risks from observed failures.
- **Measurements.** Compare the same input under the same conditions. Give units and any limitation that changes the conclusion.
- **UI.** Use a compact HTML prototype for a proposal and real captures for implementation proof.

## Design

Match the host’s controls, typography, colors, spacing, corners and interaction patterns. Apply this to apps, chat visuals and MCP apps. Keep a mock’s own styling inside the crop.

- One obvious path per task. Keep key information and actions visible. Cut extra taps, labels and controls. No nested cards or colored edge accents. Use spacing and 1px hairlines on the canvas.
- Align comparable values. Show hierarchy with position and state with contrast and familiar symbols, never color alone.
- For an unresolved pattern, inspect Mobbin flows for journeys or screens for layout on the target platform. Credit references shown.

## Visual plans and comparisons

Use the worktree’s [Duo builder](references/build.py) and [prototype.html](references/prototype.html) for visual comparisons, journeys and proposals. [Examples and input](references/duo.md). Keep the product’s design inside each frame. Dark by default unless evaluating light mode. Preserve the appearance of genuine captures.

- Lead with the result. Match data, task, scale and viewport. Keep every frame legible: phone frames side by side while each stays 300px wide, otherwise one swipe apart; desktop pages full width, each followed by a zoom of the decisive region. Before always comes last. A new flow needs just its result or a short journey in one row. Show the states needed to decide at a glance. Use working interactions only to evaluate interaction itself.
- Put the section number at its heading and restart alternative letters in each section. Never repeat the section number by the letter. Keep corresponding steps aligned in one horizontal rail. No pinned reference, switch buttons, filters, tabs, answer forms or autoplay in the presentation.
- Outline precise targets with thin dashes. Green for an addition or result, red for removal, amber for modification, blue only for the tap target. Anchor mock outlines to elements. Combine color with a familiar symbol, position or a short label. Align type and comparable values. Cut repeated explanations. Keep mock labels visible and real capture provenance discreet, outside headings.
- For a real tie give alternatives equal polish and the same states. For blind comparisons shuffle once before building and retain the mapping privately. Reuse the last design and vary only the disputed detail.
- Preview folded and open Duo and widths 382, 520, 637 and 640. Inspect the last item in each rail. Fix clipped marks, misalignment and warnings. Pass the measured contentHeight at the actual reader layout to html_render. Taking the tallest across widths leaves a gap.

## Blind UI walk

Before building, define the user’s goal and an observable failure. On the finished head (stack top only), give the independent walker only the goal, approved design if any, required platforms and isolated access to identified builds (base and head, head only for new flows). No click path, diff, PR, prior evidence or implementer claims.

Walker: stay out of source and reports. Confirm the running build. Start at the normal entry point, complete the task, leave and return. Inspect the whole screen and the interaction at normal speed. Interrupt and recover. Use the repo’s viewports, an isolated production copy and hostile data: empty, one, many, long values, failed reads, least privilege.

- **Web:** keyboard and pointer, resize mid-task. In an authorized browser session use `auditPage()` from `node references/run.js audit`.

Link fresh captures to the build and flag gaps. The lead inspects them against the goal. Missing, stale or ambiguous proof blocks readiness. After fixes, independently replay affected paths only.

## Evidence

Publish inspected real-build proof on the relevant PR/MR. For visual changes, match screenshots by task, data, viewport and crop. Identify builds and mark changed controls. Show After first and Before last, or just the result for a new flow. For interaction changes include both screenshots and video through the result, even for a single click. Synchronize comparisons in fixed full viewports without zooms or pans.

Reopen the rendered body. Check that screenshots load and match the builds and play every hosted video through the outcome. A local file, upload receipt or link alone proves none of this. Flag missing proof without repeating published evidence in chat.

## Recording

Use safe data. Inspect the whole capture for private information. Use a permitted uploader on the review host only. Never substitute local paths.

- **Web:** for each recording, match the running entry to its local artifact or commit. Pass the bundle from `node references/run.js journey <artifact-or-commit>` plus `play([...steps])`. Give each step a safe `label`; use `see` for the expected change on dynamic pages. Mark changes with `add`, `chg` and `del` selectors. See [step syntax](references/journey-step.js).
- **Cut:** use this worktree’s references path. Write `{out, before: {video, startedAt, result}, after: {…}}` and run `node references/run.js cut <file.json>`. The cut puts After on the left and prints full commit IDs or SHA-256 digests for the provenance line. Omit `before` for head only. For stills: `node references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`.
