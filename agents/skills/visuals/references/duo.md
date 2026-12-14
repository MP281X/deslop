# Duo

Write trusted local panels in a scratch JS file. A sibling CSS file is optional. Build from the worktree. The output is one offline HTML file beside the script.

```sh
python3 agents/skills/visuals/references/build.py /tmp/read.js /tmp/new.png /tmp/old.png --issue read
```

Reuse the issue key to rebuild. Choose a new key for new sections. Start each `panel(...)` call on its own line, once per section. The builder counts them. Optionally check with `--count N`. T3 supplies a session ID. Else pass `--session NAME`. A temporary SQLite counter shares the sequence across deliveries on this host. Always set `--previous N` to the highest number shown in the thread, including decisions and approval items in chat, so sections continue that sequence. Keys and session IDs stay out of HTML.

```js
const still = (path, label, mark) => media(path, label, 382, 678, null, mark)
panel(
	'Find a save',
	[
		['After', still('new.png', 'Article title', ['new', 14, 120, 225, 42])],
		['Before', still('old.png', 'Time filters', ['old', 190, 8, 177, 32])]
	],
	{meta: 'Web'}
)
const item = (tone, label) =>
	frame(200, 80, `<div style="padding:24px"><span data-outline="${tone}">${label}</span></div>`)
panel(
	'Open a saved copy',
	[
		['Select', item('tap', 'Nine Seconds')],
		['Read', item('new', 'Page 14')]
	],
	{journey: true, meta: 'Mockup'}
)
```

- A column is `[caption, firstFrame, secondFrame, …]`. Use equal frame sizes for matching steps. Short journeys fit in one row. Alternatives share a swipe rail across all steps. For example, `panel('Chapters', [['List', a, b], ['Grid', c, d], ['Before', e, f]])`. Use `blind:true` to hide variant names. An approved handoff can select just its frames with `?v=12A,13B`.
- Use `data-outline="new|old|change|tap"` on the real mock element, or a tight wrapper around an input or picture. Leave space for the dashes. Captures take rectangles in source coordinates, measured against the supplied width and height. Provide images and clips as local arguments and refer to them by basename.
- Draw mocks at their real size with `page(w, h, html)`; the frame scales them. `page(w, h, html, [x, y, cw, ch], ...marks)` zooms into a region, with marks in page coordinates. `image(key, alt)` puts a capture in a page. A landscape frame stacks its alternatives full width, so give each desktop page a zoom of the decisive region. A crop about 480px wide stays near real size in both the 728px column and the folded reader: `['Sidebar', page(1512, 982, html), page(1512, 982, html, [0, 0, 480, 312])]`. Landscape means at least 640px wide; smaller steps stay in one row.
- For meaningful motion use `media('after.mp4', 'Row stays put', 720, 974, 'result.png')` with `{seconds:4}` on the panel. Match start, duration and viewport across recordings. One play control drives all clips. A joined cut already labels both sides, so put it in a single column. Put verified builds in a footer. Inspect posters and playback before sharing.
