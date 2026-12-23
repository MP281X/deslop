# Proof

## Before/After routing

Every Before/After comparison has the same shape, so it reads the same in chat and on PRs: two columns, Before left and After right, captioned outside the image. Never caption, label or join screenshots inside one image. Metric bars are the one exception: Before above After.

- **GFM:** text-only comparisons, plan recaps, code and lint examples (`diff`), `> [!WARNING]` risks, and clips as a `| Before | After |` table (`![](/abs/clip.mp4)` in chat).
- **[Prototype](../../prototype/SKILL.md):** everything seen in chat — mockups, variants, journeys, flows, Before/After stills with marked controls and metric bars.

**One proof per change.** An interaction gets a clip through its result; anything else gets a still.

## Handoff

Send only the approved screenshots, inspected for state, scale, legibility and privacy, with the remaining brief via `t3_attachment_prepare_upload` and `t3_thread_send_attachments`. If one is missing, say so instead of describing it.

## Blind UI walk

Give a fresh walker only the goal, approved screenshots, platforms and running builds (base and finished head, or head alone for a new flow). Withhold click paths, diff, PR and claims. Confirm each build and use the same safe data and viewports with least privilege. Start at the normal entry, finish unaided, leave and return. The walk covers the affected journey with the cases below that the change can reach, not every one.

- **Cold start.** Slow the first response. Watch the skeleton give way to content for jumps, flicker or lost input.
- **Worst data.** Try empty, single-section and views of hundreds of rows, long names and transparent avatars. Force a long multiline error, retry and check for lost work or duplicate results.
- **Input.** Use touch, pointer and keyboard where supported. Open and dismiss menus, including any on bottom bars. Check what moved and which action fired.
- **Web and Dual.** Check desktop and mobile, resizing mid-task.
- **Native iOS only.** Use all three Duo poses (folded, open landscape, open portrait). Swipe across glass bars, reverse and release. Fold and rotate mid-gesture, then resume. Check focus, scroll, selection and pending work.

Ask what the walker could finish, where it stumbled and what it doubted, with failures captured through recovery. The thread that owns the PR fixes every failure, unexplained drift and doubt itself and replays the affected paths on the worst data; none is filed as decided. It asks the user only when a fix would change something they explicitly approved. Missing proof blocks 🟢 HUMAN REVIEW.

## PR evidence

Prove real builds on the PR with the same task, data, viewport and crop on both sides, and the changed controls marked, following the one-proof rule; a new flow shows After only.

- **Clips.** Record each build with `preview_recording_start` / `preview_recording_stop`, or the Simulator with T3's device command, same steps on both. A bare video URL in a table cell plays inline.
- **Stills.** `preview_snapshot` with `save: true`, or T3's device screenshot of the Simulator.
- **Upload.** See [worker](../../worker/SKILL.md#screenshots-and-video), then put them in one `| Before | After |` table, one row per change.
