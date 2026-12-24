# Proof

Every comparison is two columns, Before left and After right, captioned outside the image; metric bars are the exception. In chat use a [prototype](../../prototype/SKILL.md) for stills and, instead of a page, a `| Before | After |` table for clips (`![](/abs/clip.mp4)`), on a PR one such table with one row per change. One proof per change: a clip for an interaction, a still for the rest, from real builds with the same task, data, viewport and crop.

- **Record** with `preview_recording_start` / `preview_recording_stop`, `preview_snapshot` with `save: true`, or T3's device command for the Simulator.
- **Publish** as [worker](../../worker/SKILL.md#screenshots-and-video) says. A bare video URL in a cell plays inline.
- **Handoff.** Send only approved screenshots, inspected for privacy, via `t3_attachment_prepare_upload` and `t3_thread_send_attachments`. If one is missing, say so.

## Blind UI walk

Give a fresh walker only the goal, approved screenshots, platforms and running builds. Withhold click paths, diff, PR and claims. Use safe data with least privilege. It starts at the normal entry, finishes unaided, leaves and returns, trying what the change can reach:

- **Cold start** with a slow first response: jumps, flicker, lost input.
- **Worst data:** empty, hundreds of rows, long names, a long error, then retry; look for lost work or duplicates.
- **Input:** touch, pointer and keyboard; open and dismiss menus; check which action fired.
- **Web:** desktop and mobile, resizing mid-task. **iPhone:** all three Duo poses, folding mid-gesture; focus, scroll, selection and pending work.

It reports what it finished, where it stumbled and what it doubted. The thread that owns the PR fixes all of it and replays the paths. Missing proof blocks 🟢 HUMAN REVIEW.
