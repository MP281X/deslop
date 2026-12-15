# Duo

Write trusted local panels in a scratch JS file. A sibling CSS file styles the mocks and reaches nothing outside a crop. Build from the worktree. The offline HTML goes beside the script. Use a new `--out /tmp/read-v2.html` for revisions. Different content cannot overwrite an existing page.

```sh
python3 agents/skills/visuals/references/build.py /tmp/read.js /tmp/new.png /tmp/old.png --issue read --previous 51
```

Reuse the issue key to rebuild. Choose a new key for new sections. Start each `panel(...)` call on its own line, once per section. The builder counts them. Optionally check with `--count N`. T3 supplies a session ID. Else pass `--session NAME`. A temporary SQLite counter shares the sequence across deliveries on this host. Always set `--previous N` to the highest number shown in the thread, including decisions and approval items in chat, so sections continue that sequence. Keys and session IDs stay out of HTML.

A section is `panel(title, columns, note)`. A column is `[label, cell]`. The labels and cells choose one of four patterns.

```js
// Before and After: side by side at every width, After first.
panel('Find a save', [
	['After', shot('new.png', 'Article title', 382, 678, ['add', 14, 120, 225, 42])],
	['Before', shot('old.png', 'Time filters', 382, 678, ['del', 190, 8, 177, 32])]
])
// Variants: any other labels get letters and share one snap rail.
const server = action => crop(320, `<div class="row">Dualos ${action}</div>`)
panel(
	'Expired server',
	[
		['Button in the row', server('<span class="button" data-mark="chg">Sign in</span>')],
		['Text link', server('<a data-mark="chg">Sign in</a>')]
	],
	'Mockup'
)
// Journey: a column is [label, [step, cell], …]. Steps run down with arrows, one column per variant.
panel('Sign in again', [
	[
		'Button in the row',
		['Tap Sign in', server('<span class="button" data-mark="tap">Sign in</span>')],
		['Back in the list', server('<b data-mark="add">Connected</b>')]
	],
	[
		'Row opens a page',
		['Tap the row', crop(320, '<div class="row" data-mark="tap">Dualos</div>')],
		['Connected', server('<b data-mark="add">Connected</b>')]
	]
])
// Video proof: two clips. The heading gets one Play both control.
panel('Row stays put', [
	['After', clip('after.mp4', 'after.png', 'Row stays put', 466, 678)],
	['Before', clip('before.mp4', 'before.png', 'Row jumps', 466, 678)]
])
```

- **Columns.** After always leads and Before closes. A journey may compare After with Before or lettered variants. Give variants empty labels for a blind comparison. The optional `note` labels a mockup beside the heading.
- **Mocks.** `crop(width, html)` draws a mock at `width` px, the narrowest it holds. A narrower column scales it down and a wider one lets it grow, so write it fluid. Give a journey's steps equal sizes, because every step takes the tallest one's height. In the sibling CSS, `:scope` is the mock's root: set the app's background, colour and padding there.
- **Captures.** `shot(key, alt, w, h, ...marks)` shows an image of `w` by `h` with marks as `[tone, x, y, width, height]` in those coordinates. `clip(key, poster, alt, w, h)` shows a recording that rests on a poster of its end state. Match start, duration and viewport across clips. Pass images and clips as arguments to the builder and name them by basename. `file(key)` gives a mock the URL of one.
- **Marks.** Put `data-mark="add|chg|del|tap"` on the changed element itself. Its dashes reach 4px past it on screen, which is 8px of a mock drawn at twice its column. Where a crop or the mock's own clipping would cut them, the mark turns inward at `outline-offset: -2px` and keeps all four sides.
- **Theme.** The chrome uses T3's theme variables only and follows T3's light and dark. A mock keeps its own app's colours in both.

## Visual plans and comparisons

The template’s chrome, meaning headings, captions, hairlines, crop borders and controls, uses T3’s theme variables only. Inside a crop a mock may use its own app’s theme, dark unless evaluating light mode. Preserve the appearance of genuine captures.

- Lead with the result. Match data, task, scale and viewport. After and Before always sit side by side, After first, scaled to fit. Never stack them or scroll them sideways. A new flow needs just its result or a short journey. Show the states needed to decide at a glance. Use working interactions only to evaluate interaction itself.
- Variants share one snap rail at one height. A journey runs top to bottom with one column per variant and every step the same height. Video proof is two local clips side by side, each resting on a poster of its end state, with one Play both control in the heading.
- Mocks show the real app UI at a legible scale. Crop to the region that changed and draw it at the narrowest width that holds it. A column of a pair is about 170px wide in the folded Duo reply and 350px on desktop.
- The builder numbers each section in the thread’s sequence and restarts variant letters in each section. Never repeat the section number by the letter. No pinned reference, switch buttons, filters, tabs, answer forms or autoplay in the presentation.
- Mark every change with a dashed outline on the element itself. Green added, amber changed, red removed, blue only for the tap target. Leave the dashes room. A mark without room, such as one around a whole region, turns inward so that no crop clips it. Combine color with a familiar symbol, position or a short label. Label mockups in the heading. Chat visuals show no provenance text.
- For a real tie give alternatives equal polish and the same states. For blind comparisons shuffle once before building and retain the mapping privately. Reuse the last design and vary only the disputed detail.
- Preview with html_preview at 360 and 637, the folded and open Duo reply, and at 382, 430, 640 and 728. Inspect the last item in each rail. Fix console warnings, clipped content and misalignment. Pass the contentHeight to html_render. T3 samples the height at 320, 375, 430, 520, 640, 728, 860, 1000 and 1144 and reserves the taller adjacent sample, so place breakpoints only at those widths.

## Accepted frames

Reuse an exact clean screenshot if available. Otherwise keep the exact local Duo HTML shown for approval until handoff. Add `--frame SECTION CHOICE STEP --viewport WIDTH` with the original comparison width in CSS pixels for one accepted still. Use the displayed section number, variant letter (`After` for a comparison or `Only` for a single unlettered result) and one-based step. This extracts the second step of variant B in section 52 as reviewed at 728px.

```sh
python3 agents/skills/visuals/references/build.py /tmp/read.html --frame 52 B 2 --viewport 728
```

Pass the separate frame page to `html_preview` at the intended screen width. Check for errors, clipping and any mismatch with the approved state. Viewport media queries, fonts and live content can still change between renders. If the original width or layout is uncertain, recover the approved capture first. Only the inspected PNG goes to the main thread. The local HTML still contains all the source material.
