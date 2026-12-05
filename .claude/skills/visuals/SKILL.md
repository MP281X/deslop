---
name: visuals
description: 'Load before a preview or device tool call, an html_render, a prototype, a screenshot or recording.'
---

# Visuals

## Taste

- **Dense.** Fit more on screen in compact layouts; the fewest taps; nothing he needs hidden behind one.
- **Quiet.** Cut useless text, controls and duplicate paths: each thing shown once. Icons, official logos ([svgl](https://svgl.app)) and charts over words.
- **Colour** is subdued and means something; no bright decoration, no boxing everything in cards.
- **Consistent** across apps: one look, calm and premium like Linear, never generic.
- **Standard.** The platform's own controls and behaviour, never imitated.

## Showing

- **Everything he reads is a page**: questions and visible changes as cards on [prototype.html](references/prototype.html), never a home-made layout; plans, findings and charts as plain pages. Copy the template to the scratchpad once per thread and read only its header, above `<!-- ENGINE -->`.
- **Questions.** Each is a card, edited in place each round, `FIRST` continuing the thread's count; options lettered a, b… even for yes or no, each drawn; the reply never restates them. An answered card leaves the page and comes back only in a recap he asks for.
- **Prototypes are throwaway HTML** on the template, quick, never the app. Find the job and its root cause yourself first; versions are very different ways to do that job, at least one rethinking the whole screen or flow. Opus and Fable each design their own, then the best parts merge; drop near-copies, so two strong beat three padded. Use the gateway's `mobbin` tools for ideas and to check what the standard is. References, sources and process never show.
- **A card draws** UI as crops in the app's own styles and real data, the same data and viewport in every version; code and schemas as the changed lines; processes as steps or boxes; numbers as charts; motion as animation.
- **A visible change**, even with no question, gets a card: `Today` shows the real screen with the action or state that exposes the issue and marks the fault; each version (or the non-pickable `After`) marks its difference.
- **A plan** awaiting approval is one row per change, Today beside After.
- **Before showing** a page, `html_preview` it at widths 382 and 728 and fix anything clipped, too small to read or not comparable side by side; then `html_render` it by path with height 2000. Text outside a prototype's app is at least 13 px, in the app's theme.
- **A handoff** carries the approved versions only, as an image shot from the page T3 saved when he approved it, `~/.t3/userdata/attachments/<attachmentId>.html` (the id is in that `html_render`'s result): `vpx playwright screenshot --viewport-size=728,800 --full-page 'file://<page>?v=<decision><version>,…' <png>` (first `vpx playwright install --only-shell chromium` when it asks).

## Walking

- **One exhaustive walk** per change: use every control on the screens the change reaches, the way he would (tap, drag, type, dismiss the keyboard, swipe, scroll, leave and return, cold open, deep-link reload, a failed first request) and judge from the frames that it works, feels right and is fast, not just that it matches its card. Web in T3's browser at `AGENTS.md`'s sizes, resizing between the Duo's folded and open viewports mid-flow; iPhone views in the Device panel.
- **Fresh head.** Open a new tab and confirm the preview serves the head's commit before walking.
- **Worst cases**, entered through the data the app reads, never by editing markup: long names and labels, empty, one row, about 1,000 rows and a failed read, mixed as real data is. Access-sensitive flows: open the affected menus with the least relevant grant. Truncating rows: both with actions hidden and shown.
- **Look for** duplicates, clipping, overflow, false or missing loading, empty and error states; on the web also run [page-audit.js](references/page-audit.js)'s text plus `auditPage()` through `preview_evaluate`.

## Recording

- **Recordings**, never screenshots, prove UI, captioned with their short commit: Before on the base before the first edit, After on the head, same steps and viewport; a new flow has only After. Start at the deepest link that reaches the change. In the browser one recording is one turn: `preview_recording_start`, `preview_evaluate` with [journey.js](references/journey.js)'s text plus `play([...steps])` (its header gives the steps), `preview_recording_stop`.
- **Cut** with [compare.js](references/compare.js), which keeps only the steps that differ: write `{out, before: {video, startedAt, result}, after: {…}}` (`result` is what `play` returned) and run `node compare.js <file>` with Stash's `ffmpeg` and `ffprobe` on `PATH`, unpacked from `apps/stash/src/media/{ffmpeg,ffprobe}.zst` with `zstd -d` and made executable.
- **Built** shows a finished UI outcome: in a copy of the approved cards page, drop `Today` and `pick`, end each picked version with `<div class=add><div class=m>Built ▶ <label></div><img src="<png>" style="width:<w>px"></div>` per After step marking `add`, `chg` or `del`, and shoot it like a handoff. Each still is the After frame at the step's `end − startedAt` seconds, cropped to the union of its marked boxes plus 16 px: `ffmpeg -ss <s> -i <after video> -vf crop=<w·k>:<h·k>:<x·k>:<y·k> -frames:v 1 <png>`, `k` = video width ÷ `viewport[0]`, shown `w` CSS px wide. The recording stays in the PR.
