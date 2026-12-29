---
name: visual-output
description: 'Load before any reply longer than one line, when the user wants to see or change how something looks, moves or feels, in 2D or 3D, and to draw one idea of a round.'
---

# Visual output

```bash
cat ~/.claude/skills/visual-output/frame.html - > <scratch>/page.html <<'HTML'
<h1>Late trains show the new time</h1>
<h2>12 First screen</h2>
<p>Trips still shows the booked time when the train is late.</p>
<before><img src="/abs/before.png"></before>
<after><img src="/abs/after.png"></after>
<h2>13 Time to change trains</h2>
<p>The delay leaves less time to reach the next platform.</p>
<tile name="Time to change" value="8 min" delta="−12 min" warn>
	<sparkline values="20,18,16,13,10,8" tone="warn"></sparkline>
</tile>
<tile name="Walk to the platform">
	<bars max="10" unit=" min">
		<bar label="Stairs" value="4"></bar>
		<bar label="Lift" value="6"></bar>
	</bars>
</tile>
<h2>14 Where the delay goes</h2>
<choice name="Beside the time" pick>any HTML, CSS or SVG</choice>
<choice name="Under it">…</choice>
<h2 approve>15 Delete the old dumps</h2>
<brief><h3>Goal</h3><p>…</p><div><figure><img src="/abs/a.png"><figcaption>Liked: the map</figcaption></figure></div><h3 no>Don't</h3><p>…</p></brief>
HTML
```

`html_preview` at width 630 and 1144 (430 when checking folded phone), fix any `[visual-lint]` console warnings, look, then `html_render` it.

- Each `<h2>`: the thread's next number, a title, one sentence for someone who read nothing else, then the thing itself: screenshot, built-in visualization, `<tile>` grid, table, or exact text in `<pre>`.
- Headings, labels and captions must be self-explanatory in plain English to someone jumping in cold — never use unexplained internal codes like `E1` or `Case 3`.
- Never shrink readable artifacts (briefs, PR proof cards, dense screenshots or tables) into tiny side-by-side thumbnails; give readable images full width.
- Never duplicate the same numbers across a summary tile row and detailed charts below — show each fact once in its strongest chart.
- Never dump prose into ad-hoc colored boxes, add page-level `<style>` outside `<choice>` prototypes, or target global/template selectors (`.cards`, `.card`, `.tiles`, `body`, `section`, etc.) from inside a `<choice>` `<style>`.
- `pick` marks yours and stands if they don't mention it. None where only taste decides.
- Open questions come back on the next page under their old number.
- Briefs share a page with nothing else.
- Clips don't play in a page: `| Before | After |` table in the reply, or `<filmstrip>` for sequential keyframes.
- Preview-only console lint inside `frame.html` stays silent for the user and flags custom page `<style>` (including global/template selector escapes inside `<choice>`), text-only cards, under-filled wide layouts (<75% on wide screens), and static Three.js art previews during `html_preview`.

## Built-in blocks

All primitives fill 100% width with fluid geometry and native HTML labels (no squished SVG text). Use `tone="good|warn|bad|info|muted|1..6"`.

- **Tiles:** consecutive `<tile name value delta note good|warn|bad wide>` auto-group into a multi-column grid (1 col folded phone, 2 open Duo, up to 4 desktop). Wrap in `<tiles cols="2|3|4">` to fix desktop column count. Put a chart, screenshot or visual inside each tile — never prose alone.
- **Bars:** `<bars min max unit target target-label>` with `<bar label value was tone note>custom value</bar>` (supports negative deltas around a zero line).
- **Timelines:** `<timeline min max unit ticks now>` with `<step label start end at tone note>detail</step>` (omit `start`/`at` for an ordered milestone strip).
- **Sparklines:** `<sparkline values labels min max unit target target-label tone height>` or child `<series label values tone>` elements for multi-series trends.
- **Trace waterfalls:** `<waterfall unit total>` with `<entry label start duration depth meta tone></entry>`.
- **Matrices:** `<matrix cols min max unit tone>` with `<row label note>` and `<cell tone value>text</cell>` (`value` renders a heatmap scale, `tone` renders status cells).
- **Filmstrips:** `<filmstrip>` with `<shot label note pick|good|warn|bad>` holding keyframes; overflows activate the desktop rail (thin scrollbar, floating left/right step buttons, edge fade, drag-to-scroll, edge-releasing wheel scroll) on fine pointers while keeping native touch swipe on phones.
- **Choices:** fluid `<choice>` cards (images, SVGs, built-in charts) split available desktop width evenly (50/50 for 2, 33/33/33 for 3) and swipe in a rail on narrow screens; fixed-width UI prototypes keep their width and trigger the desktop rail when overflowing. Put a short `<small>` or `<p>` under media inside `<choice>` for built-in caption styling.
- **Standalone SVGs:** omit fixed pixel width overrides; `<svg viewBox="…">` fills 100% width cleanly.

## Prototype

The first page takes under 2 minutes, 4 in 3D, or they leave; a crude drawing is turned down whatever its idea. So take one look at the code or a picture at hand, then draw: no device, no research.

1. Four ideas they could really keep, each championing a genuinely different thesis — distinct visual language, layout/composition, mood/palette or interaction model — never slight variations or reskins of one scene or layout. Include at least one contrarian option that challenges the user's framing and goes far past the request. Nothing they turned down.
2. `<scratch>/<round>/brief.md`, at most 200 words: what it is, what is wrong today, the finish they expect, what they liked, pictures by path, then the ideas, numbered, two sentences each on what is seen.
3. One advisor subagent per idea, all at once in the background: "Draw idea 2 of <scratch>/<round>/brief.md as the `visual-output` skill says."
4. Let subagent completion notifications wake you — never run shell `sleep` polling loops. Once three ideas have returned, assemble `page.html` from the finished `[1-4].html` files and `html_render` at height 900 without touching them up:

   ```bash
   cd <scratch>/<round>
   { cat ~/.claude/skills/visual-output/frame.html; echo '<h2>12 Title</h2>'; cat $(grep -ls '</choice' [1-4].html); } > page.html
   ```

5. Do not speculatively launch the next round while they look. Wait for their reply, then start the next round from their pick (folding in any late drawing, or drawing four ways to the middle ground when they split what is good in one and wrong in another).

**Feel** needs playing: once a look is liked, put that one movement under an `<h2>`, outside `<choice>`, with `touch-action: none`, and swipe it in the simulator's Safari first.

## Draw one idea

Be the best designer you know. Read only the brief and its pictures, then write `<number>.html` beside it in one go: at most 10 KB, one state, all on what is seen. Don't check it.

```html
<choice name="One to three words"
	><style>
		.v2 {
			width: 320px;
			height: 660px;
			position: relative;
			overflow: hidden;
			border-radius: 18px;
		}
	</style
	><div class="v2">every class starts with v2</div></choice
>
```

### Two-stage 3D previews

Skip heavy renders whenever a real screenshot or interactive feel test answers the question.

1. **Art style, lighting and mood (1–2 rounds):** generate curated concept renders with the available image generation tool and embed them as `<img src="/abs/render.png">` inside `<choice>`. Keep only the core subject comparable across renders — vary camera angle, composition, silhouette, materials, lighting and palette dramatically, never cloning the same scene, props or palette across variants. Never hand-code primitive Blender `bpy` or Three.js geometry to fake concept art; if image generation fails, retry once or report `🔴`. Reserve headless Blender renders strictly for real project assets (`.glb` meshes and shaders).
2. **Camera, controls and motion feel (after art direction is picked):** use live Three.js strictly outside `<choice>` under an `<h2>` with `data-moves` and `touch-action: none`:

```html
<canvas data-stage="s2" data-moves style="width:100%;height:420px;touch-action:none"></canvas>
<script>
	stage('s2', ({THREE, scene, camera, turn}) => {})
</script>
```

Lights go in `scene`, shapes in `turn`, y is up; shadows and a faint room light are there.
