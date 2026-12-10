---
name: visuals
description: 'Load before a preview or device tool call, an html_render, a UI prototype, a screenshot, or a verification walk.'
---

# Visuals and UI

App UI and rendered chat visuals follow the same design bar: if visual output looks generic, product UI will too.

## Design taste

- **Reference first:** start from a real platform reference screen (an Apple app on iOS, or an existing Deslop screen on web) and keep standard native controls.
- **Less is more:** fix crowding by removing controls, labels, borders, and decoration rather than shrinking or nesting them.
- **Zero clicks:** key values, warnings, options, and next actions stay visible on load — not hidden behind tabs, menus, hovers, or collapsed panels.
- **Anti-slop:** use 1px hairlines directly on the canvas and consistent spacing/typography. Avoid curved colored top or left accent borders on rounded boxes, nested cards inside cards, gradient text, glass content cards, badges over headlines, three-icon feature rows, emoji headings, default shadcn/Lucide look, and prose restating what a visual shows.

## Showing in chat

- **One template:** start from [prototype.html](references/prototype.html) for both non-UI diagrams (`SECTIONS`: `plugboard`, `timeline`, `compare`, `table`, `nodes`) and UI/option comparisons (`DECISIONS` cards). Keep pure-text answers and numbered questions in plain Markdown.
- **Prototypes:** when a UI direction is open, draw 2–3 genuinely different approaches on the same real data and viewport (with unchanged context dimmed and differences marked), using `mobbin` tools for platform references when helpful. Drop near-copies.
- **Visible changes:** show `Today` (live screenshot with the fault marked) beside `After` or lettered options, with advisor model badges drawn directly on picked options.
- **Check before rendering:** run `html_preview` at widths 640 (Duo open upright) and 382, inspect both screenshots, and fix every console warning, clipping, or wrap issue before calling `html_render` by path (pass `contentHeight`, or 2000 for multi-card pages that auto-size).
- **Handoffs:** capture only approved versions from T3's saved attachment `~/.t3/userdata/attachments/<attachmentId>.html` via `vpx playwright screenshot --viewport-size=640,800 --full-page 'file://<page>?v=<no><ver>,…' <png>`.

## Adversarial stress walk

Run **one** completion walk on the finished head commit before merge (a stack's top layer only) — combining functional walking, worst-case stress testing, and user verification instead of repeating scratch walks after every edit. Re-walk only if a later fix alters UI.

- **Short-seller mindset:** try to break the live app on a production DB copy and hostile stress data (empty, 1 row, ~1,000 rows, long wrapping strings, non-round numbers, varied timestamps, failed RPCs, lowest access grant, truncating rows with actions hidden and shown) entered through real app data, not markup edits.
- **Surfaces and states:** confirm the preview serves the head commit in a fresh tab. Exercise real gestures and keyboard flows across `AGENTS.md`'s web viewports (including mid-flow folded ↔ open resize) and in the Duo Simulator (light/dark, Increase Contrast, Reduce Motion, largest text, VoiceOver reading chart values, held drag not reloading, tap-away dismissing keyboard).
- **Automated checks:** on web, run `auditPage()` (loaded once per page via `node ~/.claude/skills/visuals/references/run.js audit`) via `preview_evaluate`, and diff base vs head route captures with ImageMagick `compare` to inspect unintended visual drift. Use [recording.md](references/recording.md) for journeys, frame strips, and coverage maps when capturing PR proof.
