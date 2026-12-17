---
name: visuals
description: 'UI design, Mobbin references, prototypes, approved screenshots for handoff, visual comparisons, blind walks and evidence.'
---

# Visuals

## Output routing (Hybrid GFM + Duo HTML)

Lead with expected behavior, outcomes or UI — never what/how/why narrations. Pick the lightest surface that makes the decision obvious, and never restate rendered HTML visuals in prose below them:

| Surface                                         | Use for                                                                                                                                                                                                                                        |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Native GFM Markdown**                         | Code diffs & lint before/after · Mermaid architecture/state flows · Before/After MP4 (`![](abs/path.mp4)` in chat, hosted URL in PR) · Simple text/command option tables · Risks, warnings & missing proof (`> [!WARNING]` / `> [!IMPORTANT]`) |
| **Thin Duo HTML** ([duo.md](references/duo.md)) | 2–3 design variants & multi-step journeys from real screenshots · Cropped/marked Before & After UI stills · Multi-metric proportional bar charts · Side-by-side agent/behavior transcripts                                                     |

For Duo HTML, put [duo.css](references/duo.css) in an inline `<style>` ahead of the page and reference images by absolute path; `html_preview` and `html_render` inline them. Preview at `382`, `520` and `728`, verify flat height and zero clipping/console errors, then pass `contentHeight` to `html_render`.

## Design

Defer tokens, colours, typography, spacing and component rules to each repository’s own design system (for example `@deslop/components` in Deslop or `@dual/ui` in Dual).

- **Start from real context.** Before prototyping, explore relevant production screens/flows on the target platform via Mobbin (`search_screens`, `search_flows` — discover even if deferred), inspect the images and credit references shown. If Mobbin is unavailable, say so and use available examples; never invent a reference.
- **Test the hard case.** Answer the user’s question from the prototype without narration. Populate with realistic volume, repeated names, long values and sparse/failed states. Cut chrome and controls that change no decision while preserving accessibility.
- **Variants.** Every design question shows 2–3 genuinely different approaches with equal polish on identical task and data, plus your pick. Challenge the pick against real examples and replace weak variants instead of padding them.
- **Prototype in the real UI.** Build variants in the repository’s gallery or app, open them in the preview browser and screenshot each one; never copy design-system CSS into a mock.
- **Pilot first.** For multi-app or system-wide visual changes, prove one pilot end-to-end before propagating.

## Handoff

For an approved visual handoff, send the approved screenshots alone. Inspect every PNG against the final choice for state, scale, legibility and privacy. Send the remaining brief and images together to the main thread via `t3_attachment_prepare_upload`, the returned upload URL and `t3_thread_send_attachments`. Keep prototype code, comparison marks, current and rejected screens out of the message. If an accepted frame cannot be recovered or delivered, flag the gap instead of substituting prose.

## Blind UI walk

Before building, define the user’s goal and an observable failure. On the finished head (stack top only), give a fresh independent walker only the goal, approved design (if any), required platforms and isolated access to identified builds (base and head, or head only for new flows) — no click path, diff, PR, prior evidence or implementer claims.

Walker: stay out of source and reports. Confirm the running build. Start at the normal entry point, complete the task, leave and return. Compare the running result against approved frames on identical data across required viewports and hostile states (empty, one, many, long values, failed reads, least privilege).

- **Web:** test keyboard and pointer, resize mid-task, and check contrast, focus order and overflow in the preview browser.

Ask what the walker could identify or accomplish unaided and what evidence led there. Opening a control proves only that it opens. Fix unexplained drift and independently replay affected paths only. Missing, stale or ambiguous proof blocks readiness.

## Evidence

Publish inspected, sanitized real-build proof on the PR/MR. Match screenshots by task, data, viewport and crop; mark changed controls; show After first and Before last (or just the result for a new flow). Provenance belongs on the PR/MR, never in chat visuals. Interaction changes require both screenshots and synchronized video through the result. Flag missing proof.

### Recording

Use safe data and inspect every frame for private information. Upload via [worker screenshots and video](../worker/SKILL.md#screenshots-and-video).

- **Web:** record each build in the preview browser with `preview_recording_start` / `preview_recording_stop` on identical data and viewport, driving the same steps. Save stills with `preview_snapshot` (`save: true`).
- **Combine:** with After and Before clips, place After left and Before right (After holds its last frame until Before ends). Use `ffmpeg` on `PATH`; in Deslop without it, unpack Stash's copy with `zstd -dqo "$T/ffmpeg" apps/stash/src/media/ffmpeg.zst && chmod +x "$T/ffmpeg"`.

```sh
ffmpeg -i after.webm -i before.webm -filter_complex "[0:v]scale=-2:720,fps=30[a];[1:v]scale=-2:720,fps=30[b];[a][b]hstack" -c:v libx264 -crf 18 -pix_fmt yuv420p -movflags +faststart proof.mp4
```
