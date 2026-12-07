---
name: visuals
description: 'Load before a preview or device tool call, an html_render, a prototype, a screenshot or recording.'
---

# Visuals

## Taste

- **Once.** Each fact, logo and action appears once; no instructions, implied statements or table headers. A data screen holds names, numbers, units and verbs, no sentences, and the eye lands first on its answer or problem.
- **Text is the fallback**, in apps and in what he reads: a chart, meaningful glyph, official logo ([svgl](https://svgl.app)), colour, position or real image replaces a word wherever it can; one icon family, size and aligned column.
- **Type.** Numbers that change or line up take tabular figures, right-aligned; a missing value is `—`, never `0`, `NaN` or `-0%`; `…`, curly quotes, non-breaking units, sentence case; iPhone text uses text styles, never fixed sizes.
- **Colour** is identity or state, low chroma (row tints 8–18%); controls and marks stay ink. One louder accent, only on the action to tap. Red and green never carry state alone: add ▲▼, a shape or a label.
- **Canvas.** Rows sit on the canvas, split by space: no cards, containers or body dividers; a raised layer is a lighter surface, never a shadow. Spacing on a 4/8 px grid, tighter inside a group than between groups, one row height and gap per list. Equal page gaps top and bottom, even gaps between blocks; nested corners concentric (inner radius = outer − border − padding).
- **Dense.** Content fills the pane; bigger screens show more, not bigger, and a grid across the Duo's fold has even columns. Everything he needs visible, what needs him first; one action inline, never a drawer, popup or "…"; infinite scroll.
- **States.** Loading is skeleton rows in the waiting section; empty or failed is centred, one line plus Retry. A refresh keeps the old data, dimmed, never zeros; a failure shows once per page, not per section; no data never reads as all clear.
- **Charts** show each thing over time with the same one-tap ranges everywhere; stacked bars in app hues, opacity by share, shared x-axis, named axes; none without a time series. Bars start at zero, about four round gridlines, the unfinished period dashed; each headline number has one baseline.
- **Motion and controls.** Platform transitions, nothing snaps: at most 300 ms, entrances easing out, never `ease-in`, only transform and opacity, never from `scale(0)`, none under Reduce Motion, and a tap changes state at once. The platform's own controls, unrestyled: native buttons and links, each named, one focus ring, one action order, 44 pt targets on the iPhone. Nesting shows as an unbroken guide in the parent's dimmed hue.
- **Never** the vibecoded tells: gradient text, glass cards, a badge over a headline, three-icon feature rows, emoji headings, low-contrast dark text, default Lucide or shadcn looks, scroll fades, em-dash copy.
- Calm, dense and premium like Linear; consistent across apps; never generic.

## Showing

- **Everything he reads is a page**: questions, visible changes and plan rows as cards on [prototype.html](references/prototype.html), never a home-made layout: copy it to the scratchpad once per thread and read only below `<!-- CARDS -->`. Everything else is a plain page:
  - **Findings**: one row each, its number first, the rule it breaks and the `file:line` or frame that proves it, harm as the row's colour, how often as bars, fix or list only as an icon.
  - **A recap or status**: open cards whole, running work as rows with progress, what finished since as faded rows.
  - **A guide he follows**: numbered steps, each with the state to wait for and its undo.
  - **Advisors' picks** are drawn on the card, with their model's mark on the version they chose.
- **Questions.** Each is a card, edited in place each round, `FIRST` continuing the thread's count; options lettered a, b… even for yes or no, each drawn; the reply never restates them. An answered card leaves the page and comes back only in a recap he asks for.
- **Prototypes are throwaway HTML** on the template, quick, never the app. Find the job and its root cause yourself first; versions are very different ways to do that job, at least one rethinking the whole screen or flow. Opus and Fable each design their own, then the best parts merge; drop near-copies, so two strong beat three padded. Use the gateway's `mobbin` tools for ideas and to check what the standard is. References, sources and process never show.
- **A card draws** UI as crops in the shared look and real data, the same data and viewport in every version, with the unchanged screen around the change dimmed for context; code and schemas as the changed lines; processes as steps or boxes; numbers as charts; motion as animation. A decision that reaches several apps draws each of them. Text only in a label, for what can't be drawn.
- **A visible change**, even with no question, gets a card: `Today` is a screenshot of the running app with the action or state that exposes the issue, its fault marked; each version (or the non-pickable `After`) marks its difference.
- **A plan** awaiting approval is one `{Today, After}` card per change.
- **Before showing** a page, `html_preview` it at widths 640 (the Duo open, upright: his main view) and 382 and fix every console warning and anything clipped, unreadable or not comparable side by side; then `html_render` it by path with height 2000; the page sizes its own frame. Text outside a prototype's app is at least 13 px.
- **A handoff** carries the approved versions only, as an image shot from the page T3 saved when he approved it, `~/.t3/userdata/attachments/<attachmentId>.html` (the id is in that `html_render`'s result): `vpx playwright screenshot --viewport-size=640,800 --full-page 'file://<page>?v=<decision><version>,…' <png>` (first `vpx playwright install --only-shell chromium` when it asks).

## Walking

- **One exhaustive walk** per change: use every control on the screens the change reaches, the way he would (tap, drag, hold, swipe, type, dismiss the keyboard, scroll, leave and return, cold open, deep-link reload, a failed first request, keyboard alone on the web), and judge from the frames that it works, feels right and is fast, not just that it matches its card. Web in T3's browser at `AGENTS.md`'s sizes, resizing between the Duo's folded and open viewports mid-flow; iPhone views in the Device panel in both appearances, with Increase Contrast, Reduce Motion and the largest text size, VoiceOver reading each chart's values, where a held drag must never reload, the keyboard must close on a tap away, and launch must not flash an old screen.
- **Fresh head.** Open a new tab and confirm the preview serves the head's commit before walking.
- **Worst cases**, entered through the data the app reads, never by editing markup: long names and labels, empty, one row, about 1,000 rows that scroll without a stall, and a failed read, mixed as real data is, with non-round numbers and varied times. Access-sensitive flows: open the affected menus with the least relevant grant. Truncating rows: both with actions hidden and shown.
- **Look for** duplicates, clipping, overflow, false or missing loading, empty and error states, control edges, focus rings and chart marks under 3:1, a light widget in the dark theme, a red or green series a colour-blind eye can't tell apart, a reload that loses the range, filter or tab; on the web also run [page-audit.js](references/page-audit.js)'s `auditPage()` through `preview_evaluate`, loading its text once per page.
- **What changed beyond the marks.** Screenshot every route the change reaches at every size on the base and the head (`vpx playwright screenshot`) and diff each pair with ImageMagick's `compare`; look at every tile that differs.
- **Evidence.** The walk's frame strip, change trace and coverage map ([recording](references/recording.md)) show what froze, snapped or went untouched; walk again whatever the map leaves red.
