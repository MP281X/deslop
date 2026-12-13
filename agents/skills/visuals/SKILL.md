---
name: visuals
description: 'UI design, decisions, visual plans, blind walks, recordings and UI evidence.'
---

# Visuals

## Design

Match the host’s controls, typography, colors, spacing, corners and interaction patterns. Apply this to apps, chat visuals and MCP apps. Keep a mock’s own styling inside the crop.

- One obvious path per task. Keep key information and actions visible. Cut extra taps, labels and controls. No nested cards or colored edge accents. Use spacing and 1px hairlines on the canvas.
- Align comparable values. Show hierarchy with position and state with contrast and familiar symbols, never color alone.
- For an unresolved pattern, inspect Mobbin flows for journeys or screens for layout on the target platform. Credit references shown.

## Visual plans

Use [prototype.html](references/prototype.html). Show the proposal itself in the thread before asking for feedback, without controls or clicks needed only to reveal it. Make the actual controls work with realistic sample data. Show loading, failure and recovery when relevant. Reserve prose for constraints, evidence and decisions the demo cannot convey.

Stack independent topics vertically. Use `SECTIONS` for standalone demos. Omit empty rows and host metadata.

Show the agreed plan, not rejected options. Label mockups. Show “Awaiting approval” only if the host doesn’t. For added scope, show only the new proposal.

For UI changes, show **Before | After** side by side even on mobile (`DECISIONS` with `Today` and `After`). Match task, data, gesture and crop. Mark only changes with `.add` green, `.chg` amber, `.del` red on Before. Use a short recording through the result for motion. Identify actual builds and Simulator or device.

## Open choices

Reuse the last mock and change only what’s under discussion. For a real tie use `DECISIONS`, never static columns. Set `FIRST` to the next number across the thread. Give A and B the same data, states, viewport and polish. Try both before recommending one. For blind comparisons shuffle anonymous versions with `blind: true`, no pick.

Ask in the thread using the labels on the mockups. Accept combinations in the reply. Keep taps and keyboard input available for the demo. A comparison never collects answers or grants approval.

Preview at 382 and 640, plus 520 and 637 for responsive pairs. Fix clipping, jumps and warnings before `html_render`. For handoffs capture only approved crops with `?v=<no><letter>,…`.

## Blind UI walk

Before building, define the user’s goal and an observable failure. On the finished head (stack top only), give the independent walker only the goal, approved design if any, required platforms and isolated access to identified builds (base and head, head only for new flows). No click path, diff, PR, prior evidence or implementer claims.

Walker: stay out of source and reports. Confirm the running build. Start at the normal entry point, complete the task, leave and return. Inspect the whole screen and the interaction at normal speed. Interrupt and recover. Use the repo’s viewports, an isolated production copy and hostile data: empty, one, many, long values, failed reads, least privilege.

- **Web:** keyboard and pointer, resize mid-task. In an authorized browser session use `auditPage()` from `node references/run.js audit`.

Return observations with fresh captures tied to the build, including failures and gaps. The lead inspects them against the goal. Missing, stale or ambiguous proof blocks readiness. After fixes, independently replay affected paths only.

## Evidence

Show proof in the thread and the intended PR: actual captures you inspected, same task, data and crop on identified builds, Before and After comparable, with a recording through the result for motion. Never instructions or click paths in their place. Never fabricate captures; label mocks and stand-ins as such. Reopen the published PR and check each capture loads, matches its build and plays through the result.

## Recording

Use safe data. Inspect the whole capture for private information. Use a permitted uploader on the review host only. Never substitute local paths.

- **Web:** for each recording, match the running entry to its local artifact or commit. Pass the bundle from `node references/run.js journey <artifact-or-commit>` plus `play([...steps])`. Give each step a safe `label`; use `see` for the expected change on dynamic pages. Mark changes with `add`, `chg` and `del` selectors. See [step syntax](references/journey-step.js).
- **Cut:** from the worktree, use the loaded skill’s absolute references path. Write `{out, before: {video, startedAt, result}, after: {…}}` and run `node references/run.js cut <file.json>`. The cut labels each side with the ID recorded by the journey and prints full commit IDs or SHA-256 digests. Omit `before` for head only. For stills: `node references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`.
