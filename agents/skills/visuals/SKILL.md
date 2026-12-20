---
name: visuals
description: 'UI design, Mobbin references, prototypes, approved screenshots for handoff, visual comparisons, blind walks and evidence.'
---

# Visuals

## Output routing

Every Before/After comparison has the same shape, so it reads the same in chat and on PRs: two columns, Before left and After right, captioned outside the image. Never caption, label or join screenshots inside one image. Metric bars are the one exception: Before above After.

- **GFM:** text comparisons, plan recaps and option tables, code and lint examples (`diff`), Mermaid flows, `> [!WARNING]` risks, and clips as a `| Before | After |` table (`![](/abs/clip.mp4)` in chat).
- **Duo page** ([duo.md](references/duo.md)): screenshots only — Before/After stills with marked controls, design variants and journeys, metric bars. A page with no screenshot or bar is a GFM table instead.

**One proof per change.** A change that moves gets a clip; a static one gets a still. Never show stills and a clip of the same change, since they repeat each other.

## Design

Tokens, colours, type, spacing and components belong to each repository's design system (`@deslop/components`, `@dual/ui`).

- **Real context.** Before prototyping, look at production screens and flows on the target platform with Mobbin (`search_screens`, `search_flows`) and credit what you show. If Mobbin is unavailable, say so; never invent a reference.
- **Real UI.** Build variants from the design system's primitives in the repository's gallery or app, with realistic data, open them in the preview browser and screenshot each one beside its Mobbin reference. Label anything that can't be built yet (such as iPhone without the Mac) `Mockup`.
- **Hard case.** Use realistic volume, repeated names, long values, empty and failed states. Cut chrome that changes no decision.
- **Variants.** Show 2–3 genuinely different approaches on the same task and data, plus your pick.
- **Pilot.** For multi-app changes, prove one app end to end before propagating.

## Handoff

Send only the approved screenshots, inspected for state, scale, legibility and privacy, with the remaining brief via `t3_attachment_prepare_upload` and `t3_thread_send_attachments`. If one is missing, say so instead of describing it.

## Blind UI walk

On the finished head, give a fresh walker only the goal, the approved screenshots, the platforms and the running builds (base and head, or head only for a new flow) — no click path, diff, PR or claims. The walker confirms which build is running, starts at the normal entry point, completes the task, leaves and returns, on the same data and viewports, including empty, many, long and failed states, least privilege, keyboard and pointer, and a mid-task resize. Ask what it could do unaided and why. Fix unexplained drift and replay only the affected paths; missing proof blocks 🟢 READY FOR HUMAN REVIEW.

## Evidence

Prove real builds on the PR with the same task, data, viewport and crop on both sides, and the changed controls marked. Follow the one-proof rule: a clip through the result for interactions, a still otherwise; a new flow shows After only. Use safe data and inspect every frame for private information.

- **Clips.** Record each build with `preview_recording_start` / `preview_recording_stop`, same steps on both. A bare video URL in a table cell plays inline.
- **Stills.** `preview_snapshot` with `save: true`.
- **Upload.** See [worker](../worker/SKILL.md#screenshots-and-video), then put them in one `| Before | After |` table, one row per change.
