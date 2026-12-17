---
name: visuals
description: 'UI design, Mobbin references, prototypes, approved screenshots for handoff, visual comparisons, blind walks and evidence.'
---

# Visuals

## Output routing

Use the lightest surface that makes the answer obvious. Before is always left or first.

- **GFM:** code and lint examples (`diff`), Mermaid flows, Before/After video as a two-clip table (`![](/abs/clip.mp4)` in chat), simple option tables, `> [!WARNING]` risks.
- **Duo page** ([duo.md](references/duo.md)): design variants and journeys from real screenshots, marked Before/After stills, metric bars, Before/After behavior, plan recaps.

## Design

Tokens, colours, type, spacing and components belong to each repository's design system (`@deslop/components`, `@dual/ui`).

- **Real context.** Before prototyping, look at production screens and flows on the target platform with Mobbin (`search_screens`, `search_flows`) and credit what you show. If Mobbin is unavailable, say so; never invent a reference.
- **Real UI.** Build variants in the repository's gallery or app, open them in the preview browser and screenshot each one.
- **Hard case.** Use realistic volume, repeated names, long values, empty and failed states. Cut chrome that changes no decision.
- **Variants.** Show 2–3 genuinely different approaches on the same task and data, plus your pick.
- **Pilot.** For multi-app changes, prove one app end to end before propagating.

## Handoff

Send only the approved screenshots, inspected for state, scale, legibility and privacy, with the remaining brief via `t3_attachment_prepare_upload` and `t3_thread_send_attachments`. If one is missing, say so instead of describing it.

## Blind UI walk

On the finished head, give a fresh walker only the goal, the approved screenshots, the platforms and the running builds (base and head, or head only for a new flow) — no click path, diff, PR or claims. The walker confirms which build is running, starts at the normal entry point, completes the task, leaves and returns, on the same data and viewports, including empty, many, long and failed states, least privilege, keyboard and pointer, and a mid-task resize. Ask what it could do unaided and why. Fix unexplained drift and replay only the affected paths; missing proof blocks readiness.

## Evidence

Prove real builds on the PR: screenshots matched by task, data, viewport and crop, with changed controls marked. Interaction changes also need video through the result; a new flow shows After only. Use safe data and inspect every frame for private information.

- **Video.** Record each build with `preview_recording_start` / `preview_recording_stop`, same data, viewport and steps. For an existing flow, upload both and put them in a `| Before | After |` table (a bare video URL in a cell plays inline); a new flow needs only the After clip.
- **Stills.** `preview_snapshot` with `save: true`.
- **Upload.** See [worker](../worker/SKILL.md#screenshots-and-video).
