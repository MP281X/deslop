---
name: visuals
description: 'Load before a preview or device tool call, an html_render, a prototype, a screenshot or recording.'
---

# Visuals

## Showing

- **Render a page only when a visual beats Markdown.** Use a rendered page for UI mockups or screenshots, before/after diffs, charts/metrics, flows/diagrams, findings tables with severity colours and frequency bars, or an in-place status board. Never render a page that is just prose, bullet lists or pure-text questions (write those directly in Markdown), never ship unstyled default-font HTML, and never wrap text inside nested coloured boxes.
- **Visual cards** (UI changes, visual questions, visual plans) always start from [prototype.html](references/prototype.html), never a hand-rolled layout: copy it to the scratchpad once per thread and edit only below `<!-- CARDS -->`.
  - **Findings**: one row per finding with its number, the rule broken and the `file:line` or frame that proves it, row colour by severity, frequency bars, and an icon for fix vs list-only.
  - **Status or recap**: keep one `status.html` per thread updated in place (open cards shown whole, running work with progress bars, recently finished items faded) and render it only when he asks or at major phase transitions, never per delegate finish.
  - **Guides he follows**: numbered steps, each with the state to wait for and how to undo it.
  - **Advisors' picks**: draw each advisor's model badge directly on the version they picked.
- **Questions.** One card per question, updated in place each round with `FIRST` continuing the thread count. Letter options a, b… even for yes/no, and draw every option; never restate them in chat. Remove answered cards from the page and bring them back only if he asks for a recap.
- **Prototypes** are quick throwaway HTML on the template, never the real app. Understand the job and root cause first; make versions genuinely different approaches, with at least one rethinking the whole screen or flow. Have the UI models from `pair.md` design independent takes, merge the best parts, and drop near-copies (two strong versions beat three padded ones). Use the gateway's `mobbin` tools for inspiration and platform standards. Never show references, sources or process on the page.
- **What each card draws:** UI as crops in the shared look with real data, identical data and viewport across versions, and unchanged context dimmed around the change; code and schemas as changed lines; processes as flows or boxes; numbers as charts; motion as animation. When a decision spans multiple apps, draw each affected app. Keep text to short labels for what cannot be drawn.
- **Visible changes**, even without a question, get a card: `Today` is a screenshot of the running app showing the problem with the fault marked; each version (or non-pickable `After`) marks its difference.
- **Plans** awaiting approval use one `{Today, After}` card per change.
- **Before rendering**, run `html_preview` at widths 640 (iPhone Duo open upright, his main view) and 382, and fix every console warning plus any clipping, unreadability or misaligned comparison. Then call `html_render` by path with height 2000 (the page sizes its own frame). Keep text outside app mockups at least 13 px.
- **Handoffs** carry only the approved versions as an image captured from T3's saved HTML attachment `~/.t3/userdata/attachments/<attachmentId>.html` (from `html_render`'s result): `vpx playwright screenshot --viewport-size=640,800 --full-page 'file://<page>?v=<decision><version>,…' <png>` (run `vpx playwright install --only-shell chromium` first if prompted).

## Walking

- **One exhaustive walk** after the area's last fix: exercise every control the change reaches the way he uses it (tap, drag, hold, swipe, type, dismiss keyboard, scroll, leave and return, cold open, deep-link reload, failed first request, keyboard-only on web) and verify from the frames that it works, feels right and is fast—not just that it matches the card. Walk web in T3's browser at `AGENTS.md`'s sizes (resizing between Duo folded and open mid-flow) and iPhone in the Device panel in light and dark appearances with Increase Contrast, Reduce Motion, largest text size and VoiceOver reading chart values (held drags never reload, tapping away closes the keyboard, launch never flashes a stale screen). Re-walk only when a later fix changes another screen.
- **Fresh head.** Open a new tab and verify the preview serves the head commit before walking.
- **Worst cases** entered through real app data, never by editing markup: long names and labels, empty state, one row, ~1,000 rows scrolling smoothly, and a failed read, mixed realistically with non-round numbers and varied timestamps. Test access-sensitive menus with the lowest applicable grant, and truncating rows with actions both hidden and shown.
- **Check for** duplicates, clipping, overflow, missing or false loading/empty/error states, control edges/focus rings/chart marks below 3:1 contrast, light widgets in dark mode, colour-blind-unsafe red/green series, and reloads that drop the active range, filter or tab. On web, run [page-audit.js](references/page-audit.js)'s `auditPage()` via `preview_evaluate` (loading it once per page).
- **Catch unintended changes.** Screenshot every affected route at every size on base and head (`vpx playwright screenshot`), diff each pair with ImageMagick `compare`, and inspect every differing tile.
- **Evidence.** The walk's frame strip, change trace and coverage map ([recording](references/recording.md)) expose freezes, snaps and uncovered controls; re-walk anything the map leaves red.
