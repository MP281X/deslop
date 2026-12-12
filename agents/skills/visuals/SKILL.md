---
name: visuals
description: 'HTML proposals (including architecture), comparisons, UI design, preview/device work, captures and adversarial UI walks.'
---

# Visuals and UI

Resolve references from this skill’s directory, using the checkout copy when editing it.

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

- **One template:** use [prototype.html](references/prototype.html) for diagrams and tables (`SECTIONS`) or UI options (`DECISIONS`). Show the decision and only the evidence that changes it. Reflow wide figures on phones instead of shrinking the labels. Link the full audit instead of rendering it inline. Keep plain answers and numbered questions in Markdown.
- **Prototypes:** compare distinct approaches on the same real data and viewport. On iPhone, use captures from the actual Effect UI builds in the Duo Simulator. HTML may frame them, never redraw the UI or composite system chrome. Distinguish a physical device from the Simulator and label the build; don't call an unrelated installed build “Today”. Show a recording for motion.
- **Visible changes:** show `Today` (live screenshot with the fault marked) beside `After` or lettered options, crediting actual advisors on picked options unless comparing blind.
- **Check before rendering:** run `html_preview` at widths 640 (Duo open upright) and 382, inspect both screenshots, and fix every console warning, clipping, or wrap issue before calling `html_render` by path (pass `contentHeight`, or 2000 for multi-card pages that auto-size).
- **Handoffs:** capture only approved versions from T3's saved attachment `~/.t3/userdata/attachments/<attachmentId>.html` via `vpx playwright screenshot --viewport-size=640,800 --full-page 'file://<page>?v=<no><ver>,…' <png>`.

## Adversarial stress walk

Run **one** completion walk on the finished head commit before merge (a stack's top layer only) — combining functional walking, worst-case stress testing, and user verification instead of repeating scratch walks after every edit. Re-walk only if a later fix alters UI.

- **Short-seller mindset:** try to break the live app on a production DB copy and hostile stress data (empty, 1 row, ~1,000 rows, long wrapping strings, non-round numbers, varied timestamps, failed RPCs, lowest access grant, truncating rows with actions hidden and shown) entered through real app data, not markup edits.
- **Surfaces and states:** confirm the preview serves the head commit in a fresh tab. Exercise real gestures and keyboard flows across `AGENTS.md`'s web viewports (including mid-flow folded ↔ open resize) and in the Duo Simulator (fold and unfold mid-gesture, light/dark, Increase Contrast, Reduce Transparency, Reduce Motion, largest text, VoiceOver reading chart values, held drag not reloading, tap-away dismissing keyboard).
- **Web audit:** run `auditPage()` from `node references/run.js audit` in the authorized browser context. Inspect base vs head captures for unintended drift.

## Recording

Capture the real build with safe fixtures. For layout use stills; for behavior record the same task and viewport on base and head (new flow: head only). Start at the deepest link that reaches the change. Label the short commit and source. If the base wasn't recorded, run it again; never relabel another build.

### Native

Use T3’s device panel and the bound `agent-device` command from `device_open`. Open the app first. Use `record start`, perform the gesture, then `record stop`; inspect the exported clip. Capture both poses for fold-sensitive changes. Browser journeys and HTML prototypes cannot prove native behavior.

### Web

Run from the worktree, replacing `references/` below with the loaded skill’s absolute references path. Use the T3 browser only when browser work was requested.

- **Run a browser journey** in one turn: `preview_recording_start`, read the helper bundle with `node references/run.js journey`, pass it + `play([...steps])` to `preview_evaluate`, then `preview_recording_stop`.
  - `'Name'` or `{click: 'Name'}` clicks the visible element with that accessible name or CSS selector (`#`, `.`, `[`, `:`, `>`).
  - `{type, into}` types into a field (must retain text); `{press}` presses a key.
  - `{drag: 'Name', by: [dx, dy]}` drags by CSS pixels; `{swipe: 'up'|'down'|'left'|'right', on?: 'Name'}` swipes across target or page; `{hold: 'Name', ms: 800}` holds without clicking.
  - `{see}` waits for text (never a timer). Click/hold passes only if URL or a static region changes; drag/hold also passes on value/`aria-valuenow` change; swipe on scroll; key on focus move. On pages with live clocks, require `see`.
  - Every step takes a `label` naming the action and field (never typed/private text). Optional `add`, `chg`, `del` (CSS selector, name, or list) dash boxes green, amber, and red on the cut. First failed step or navigation ends the run.
- **Cut:** write `{out, before: {video, startedAt, result}, after: {…}}` and run `node references/run.js cut <file.json>`. It auto-unpacks Stash's `ffmpeg`/`ffprobe`, aligns matching steps side by side, and writes `-strip.png` and `-coverage.png` beside `out`.
- **Still:** `node references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`. Use the step’s end relative to the recording start in seconds and the marked boxes plus 16 px. Keep the recording for interactions.
