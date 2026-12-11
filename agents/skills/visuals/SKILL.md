---
name: visuals
description: 'Load before a preview or device tool call, an html_render, designing or changing UI, a screenshot, or a verification walk.'
---

# Visuals and UI

## Design taste

- **Reference first:** start from a real platform screen (an Apple app on iOS, an existing Deslop screen on web). Question which steps and controls the user could do without.
- **Less is more:** fix crowding by removing controls, labels, borders, and decoration rather than shrinking or nesting them.
- **Zero clicks:** key values, warnings, options, and next actions stay visible on load — not hidden behind tabs, menus, hovers, or collapsed panels.
- **Anti-slop:** use 1px hairlines directly on the canvas and consistent spacing/typography. Avoid curved colored top or left accent borders on rounded boxes, nested cards inside cards, gradient text, glass content cards, badges over headlines, three-icon feature rows, emoji headings, default shadcn/Lucide look, and prose restating what a visual shows.

## iPhone Duo

- **One shared foundation:** follow Apple's guidance for native Liquid Glass, navigation, typography, spacing, controls, feedback and transitions. Improve the shared Effect UI components first. Vary the content and interactions only where the task benefits; no bespoke theme per app.
- **Design both poses together:** one-handed folded; open earns its width with useful context, not stretched rows. Keep selection, focus, scroll position and in-flight work through the fold and back.
- **Design the time between frames:** respond to the gesture immediately, allow reversal, and keep content still under the finger as data arrives. Show the useful part first without hiding stale or failed reads. Judge motion on the Simulator, not a still.
- **Feel first:** replay a real task. Does a swipe track the finger, can it reverse, does anything flash, jump or lose its place? Use timings to explain what happened, not as the goal. Compare equivalent runs on the same target, data, pose and cache state; separate interrupted visits from completions.

## Showing in chat

- **One template:** start from [prototype.html](references/prototype.html) for both non-UI diagrams (`SECTIONS`: `plugboard`, `timeline`, `compare`, `table`, `nodes`) and UI/option comparisons (`DECISIONS` cards). Keep pure-text answers and numbered questions in plain Markdown.
- **Prototypes:** compare distinct approaches on the same real data and viewport. On iPhone, use captures from the actual Effect UI builds in the Duo Simulator. HTML may frame them, never redraw the UI or composite system chrome. Label the build and capture source; don't call an unrelated installed build “Today”. Show a recording for motion.
- **Visible changes:** show `Today` (live screenshot with the fault marked) beside `After` or lettered options, with advisor model badges on picked options unless comparing blind.
- **Check before rendering:** run `html_preview` at widths 640 (Duo open upright) and 382, inspect both screenshots, and fix every console warning, clipping, or wrap issue before calling `html_render` by path (pass `contentHeight`, or 2000 for multi-card pages that auto-size).
- **Handoffs:** capture only approved versions from T3's saved attachment `~/.t3/userdata/attachments/<attachmentId>.html` via `vpx playwright screenshot --viewport-size=640,800 --full-page 'file://<page>?v=<no><ver>,…' <png>`.

## Adversarial stress walk

Run **one** completion walk on the finished head commit before merge (a stack's top layer only) — combining functional walking, worst-case stress testing, and user verification instead of repeating scratch walks after every edit. Re-walk only if a later fix alters UI.

- **Short-seller mindset:** try to break the live app on a production DB copy and hostile stress data (empty, 1 row, ~1,000 rows, long wrapping strings, non-round numbers, varied timestamps, failed RPCs, lowest access grant, truncating rows with actions hidden and shown) entered through real app data, not markup edits.
- **Surfaces and states:** confirm the preview serves the head commit in a fresh tab. Exercise real gestures and keyboard flows across `AGENTS.md`'s web viewports (including mid-flow folded ↔ open resize) and in the Duo Simulator (fold and unfold mid-gesture, light/dark, Increase Contrast, Reduce Transparency, Reduce Motion, largest text, VoiceOver reading chart values, held drag not reloading, tap-away dismissing keyboard).
- **Automated checks:** on web, run `auditPage()` (loaded once per page via `node ~/.claude/skills/visuals/references/run.js audit`) via `preview_evaluate`, and diff base vs head route captures with ImageMagick `compare` to inspect unintended visual drift. Use [recording.md](references/recording.md) for journeys, frame strips, and coverage maps when capturing PR proof.
