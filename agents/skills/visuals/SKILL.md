---
name: visuals
description: 'UI design, decisions, approval and merge recaps, blind walks, recordings and PR/MR proof.'
---

# Visuals

## Design

Follow platform conventions, then the surrounding product. Use its controls, typography, colors, spacing, corners and interaction patterns. Apply this to apps, chat visuals and MCP apps. Keep a mock’s own styling inside the crop.

- One obvious path per task. Keep key information and actions visible. Cut extra taps, labels and controls. No nested cards or colored edge accents. Use spacing and 1px hairlines on the canvas.
- Align comparable values. Show hierarchy with position and state with contrast and familiar symbols, never color alone. Dim empty parents without losing the path to their children. Keep selected options removable at zero.
- For an unresolved pattern, inspect Mobbin flows for journeys or screens for layout on the target platform. Credit references shown.
- **Deslop iOS:** use shared Effect UI and native Liquid Glass controls. Design one-handed folded and useful extra context open. Keep selection, focus, scroll and pending work across folds. Respond immediately, allow reversal and keep content still under the finger. Surface stale and failed reads.

## One visual recap

Use [prototype.html](references/prototype.html). Keep the same topics, order and comparisons across all three views. Stack independent topics vertically. Use `SECTIONS` with `recap` rows for scope, outcomes and actions. Omit empty rows and host metadata.

- **Approval:** show the agreed plan, not rejected options. Label mockups. Show “Awaiting approval” once, not as another numbered question.
- **PR/MR:** translate those rows to the host’s Markdown. Replace promises and mocks with actual captures, measurements or exact output. Keep each layer to its own changes.
- **Merge review:** show the verified recap in chat with the same evidence. Call out deviations, risks and manual steps only where needed.

For UI changes, show **Before | After** side by side even on mobile (`DECISIONS` with `Today` and `After`, no vote). Match task, data, gesture and crop. Mark only changes: `.add` green, `.chg` amber, `.del` red on Before. Use a short recording through the result for motion. Identify actual builds and Simulator or device.

## Open choices

Reuse the last mock and change only what’s under discussion. For a real tie use `DECISIONS`, never static columns. Set `FIRST` to the next question number. Give A and B the same data, states, viewport and polish. Try both before recommending one. For blind comparisons shuffle anonymous versions with `blind: true`, no pick.

Preview at 382 and 640, plus 520 and 637 for responsive pairs. Fix clipping, jumps and warnings before `html_render`. For handoffs capture only approved crops with `?v=<no><letter>,…`.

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
