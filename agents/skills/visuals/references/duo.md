# Duo

Write trusted panels in a scratch JS file; a sibling CSS file styles its mocks and reaches nothing outside them. Build from the worktree with every image and clip as an argument, named by basename. Sections number on from `--first N`, one past the highest number already in the thread, decisions included. A revision needs a new `--out`, because an approved page is never overwritten.

```sh
python3 agents/skills/visuals/references/build.py /tmp/read.js /tmp/new.png /tmp/old.png --first 52
```

A section is `panel(title, columns, note, pick)`, each call on its own line. A column is `[label, cell]`. Labels pick the pattern:

```js
const server = action => crop(320, `<div class="row">Dualos ${action}</div>`)
// Design question: 2–3 lettered variants side by side, with `pick` the letter you recommend. The builder refuses a mockup with one variant or no pick.
panel(
	'Expired server',
	[
		['Button in the row', server('<span class="button" data-mark="chg">Sign in</span>')],
		['Text link', server('<a data-mark="chg">Sign in</a>')]
	],
	'Mockup',
	'A'
)
// Rows: a column is [label, [row, cell], …]. Numbered rows run down with the variants side by side in each. Parts compared share row names; a flow whose steps differ names its own.
panel(
	'Sign in again',
	[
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
	],
	'Mockup',
	'A'
)
// Before and After: real captures side by side, After first, each cropped to the compared area.
panel('Find a save', [
	['After', shot('new.png', 'Article title', 669, 951, ['area', 0, 0, 669, 420], ['add', 14, 120, 225, 42])],
	['Before', shot('old.png', 'Time filters', 669, 951, ['area', 0, 0, 669, 420], ['del', 190, 8, 177, 32])]
])
// Video proof: the PR's cut clip on a poster of its end state, then the same run as numbered rows of stills.
panel('Row stays put', [
	['After', clip('after.mp4', 'after.png', 'Row stays put', 669, 951)],
	['Before', clip('before.mp4', 'before.png', 'Row jumps', 669, 951)]
])
```

- **Frames.** No frame is taller than 320px, or 260px under 640px, and none sits in a card. Columns share the width but never shrink a mock below half its drawn width, held between 170px and 340px; past that the whole table scrolls sideways so rows stay aligned.
- **Mocks.** `crop(width, html)` draws the real app UI at `width` px, the narrowest it holds, and scales to fit the frame. The page loads the web design system's own sheets inside each mock, so draw web UI with its `ui-*` classes on its tokens, as the gallery shows them; the sibling CSS adds only what the system lacks, with `:scope` as the mock's root. Label mockups with `note`.
- **Captures.** `shot(key, alt, w, h, ...marks)` takes marks as `[tone, x, y, width, height]` in capture pixels; one `['area', x, y, width, height]` shows only that region so it stays legible. `clip(key, poster, alt, w, h)` gets one Play control per section. Match task, data, viewport, start and duration across sides. `file(key)` gives a mock a media URL. Pass the app's fonts as `.woff2` files named after their family, hyphens for spaces (the web's Geist Mono: copy `packages/components/src/web/fonts/geist-mono-latin-wght-normal.woff2` and pass it as `Geist-Mono-Variable.woff2`, the family `tokens.css` names), so mocks never render in a fallback.
- **Marks.** `data-mark="add|chg|del|tap"` on the changed element: green added, amber changed, red removed, blue tapped. A mark that would be clipped turns inward.
- **Variants.** Genuinely different approaches with equal polish, drawn from the same markup, data and order, changing only what the variant decides. Split a large screen into rows of the parts compared instead of one tall sheet. The preview warns when a shared row's content differs. For a blind comparison give empty labels, shuffle once and keep the mapping private.
- **Chrome.** T3 theme variables only. No provenance, tabs, filters, forms or autoplay.

Preview with `html_preview` at 382 and 728. Fix console errors and warnings, clipping and the last column, then pass `contentHeight` to `html_render`.

## Accepted frames

Reuse an exact clean screenshot when there is one. Otherwise keep the approved Duo HTML until handoff and extract one still with the section number, its letter (`After`, or `Only` for a single result) and its one-based step, at the width it was reviewed:

```sh
python3 agents/skills/visuals/references/build.py /tmp/read.html --frame 52 B 2 --viewport 728
```

Preview the frame page at the intended width and check it against the approved state. Only the inspected PNG goes to the main thread. If the width or layout is uncertain, recover the approved capture first.
