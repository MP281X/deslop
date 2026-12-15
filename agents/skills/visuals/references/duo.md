# Duo

Write trusted local panels in a scratch JS file. A sibling CSS file styles the mocks and reaches nothing outside a crop. Build from the worktree. The output is one offline HTML file beside the script.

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

## Accepted frames

Reuse an exact clean screenshot if available. Otherwise keep the exact local Duo HTML shown for approval until handoff. Give revisions separate output paths. Add `--frame SECTION CHOICE STEP` for one accepted still. Use the displayed section number, variant letter (`After` for a comparison or `Only` for a single unlettered result) and one-based step. This extracts the second step of variant B in section 52.

```sh
python3 agents/skills/visuals/references/build.py /tmp/read.html --frame 52 B 2
```

Pass the separate frame page to `html_preview` at the intended screen width. Check for errors, clipping and any mismatch with the approved state. Only the inspected PNG goes to the main thread. The local HTML still contains all the source material.
