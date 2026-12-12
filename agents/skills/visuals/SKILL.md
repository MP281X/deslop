---
name: visuals
description: 'HTML proposals, comparisons, UI design, blind walks, recordings and PR/MR media.'
---

# Visuals

## Design

Keep what already works. Change the fewest controls needed for the task. Prefer layout, contrast and familiar symbols to extra labels, badges and charts. Use Mobbin to resolve a specific question: flows for journeys, screens for layout. Inspect the images on the right platform and cite any reference shown.

- **All surfaces, including proposals and MCP apps:** no nested cards. Put content directly on the canvas. Use spacing and 1px hairlines instead of padded boxes, repeated headings and colored edge accents. Keep key values, warnings and next actions visible without clicking.
- **Web:** use the repo’s components and tokens. Align comparable values. Show hierarchy with position and state with contrast or icons. Dim empty parents without losing the path to their children. Keep selected options removable at zero.
- **Deslop iOS:** use shared Effect UI and native Liquid Glass controls. Design one-handed folded and useful extra context open. Keep selection, focus, scroll and pending work across folds. Respond immediately, allow reversal and keep content still under the finger. Surface stale and failed reads.

## Showing a result or decision

Use [prototype.html](references/prototype.html). Stack independent topics vertically. Reserve columns for the same task on the same data. Use `SECTIONS` for standalone views.

For UI changes, show **Before | After** side by side, even on mobile (`DECISIONS` with `Today` and `After`, no vote). Crop to the affected controls, aligning the same gesture and result. Mark only the changes with dashed outlines: `.add` green, `.chg` amber, `.del` red on Before. Use a short recording for motion. Label proposals as mocks, never proof.

Build alternatives independently from the same brief, data, states and viewport. Vary how the task works, not just styling. Give each equal polish. Try the same task in each before recommending one. For user-judged comparisons, use `blind: true` with two fluid versions, shuffled and anonymous, without a pick. If only one survives, show After, not a vote.

- For proof, frame real captures in HTML. Identify the build and Simulator or physical device.
- Match T3’s type, colors, `--radius`, control sizes and interaction states. Keep product styling inside the crop. Preview at 382 and 640, and at 520 and 637 for responsive pairs. Fix jumps, clipping, overflow and console warnings before `html_render`.
- For handoffs capture only approved crops from `~/.t3/userdata/attachments/<attachmentId>.html` with `vpx playwright screenshot --viewport-size=640,800 --full-page 'file://<page>?v=<no><ver>,…' <png>`.

## Blind UI walk

Before building, define the user’s goal and an observable failure. On the finished head (stack top only), give the independent walker only the goal, approved design if any, required platforms and isolated access to identified builds (base and head, head only for new flows). No click path, diff, PR, prior evidence or implementer claims.

Walker: stay out of source and reports. Confirm the running build. Start at the normal entry point, complete the task, leave and return. Inspect the whole screen and the interaction at normal speed. Interrupt and recover. Use the repo’s viewports, an isolated production copy and hostile data: empty, one, many, long values, failed reads, least privilege.

- **Web:** keyboard and pointer, resize mid-task. In an authorized browser session use `auditPage()` from `node references/run.js audit`.
- **Duo Simulator:** fold mid-gesture, reverse and resume. Check jumps, keyboard focus, chart scrubbing, VoiceOver, largest text, contrast, light/dark and reduced motion/transparency. Compare like data, pose and cache state; distinguish interrupted actions.

Return observations with fresh captures tied to the build, including failures and gaps. The lead inspects them against the goal. Missing, stale or ambiguous proof blocks readiness. After fixes, independently replay affected paths only.

## PR media

Use fresh blind walk captures with safe data. Align before/after crops for layout. For interactions, record the same action through its result. Include the approved crop if available. Label the platform and builds, not what’s already visible.

Inspect the full capture for private data. Upload only to the PR host through T3 or MCP. If unavailable, request a one-off host upload. Never use a local path. Put each video URL in its own paragraph. Check images and playback in the rendered PR.

## Recording

- **Native:** use the bound device command to record the gesture in both poses when fold-sensitive.
- **Web:** when browser work is requested, bracket `preview_evaluate` with `preview_recording_start` and `preview_recording_stop`. Pass the bundle from `node references/run.js journey` plus `play([...steps])`. Give each step a safe `label`; use `see` for the expected change on dynamic pages. Mark changes with `add`, `chg` and `del` selectors. See [step syntax](references/journey-step.js).
- **Cut:** from the worktree, use the loaded skill’s absolute references path. Write `{out, before: {video, startedAt, result}, after: {…}}` and run `node references/run.js cut <file.json>`. Omit `before` for head only. For stills: `node references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`.
