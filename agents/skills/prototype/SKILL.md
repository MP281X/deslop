---
name: prototype
description: 'Throwaway inline HTML visuals for chat: mockups, variants, flows, diagrams, Before/After screenshots and metric bars, via html_preview and html_render.'
---

# Prototype

Show every visual in chat as one inline HTML document: planning mockups, variants, flows, diagrams, Before/After screenshots and metric bars. Sketch many directions this way before any real code; real builds, Simulator captures and browser screenshots only prove a settled direction ([ui](../ui/SKILL.md)).

## Loop

1. Pass the page as `html`, never a file: `<style>` with the stylesheet below, then one `<section>` per item. No server, build or page file; local images go by absolute path.
2. `html_preview` in dark mode at widths `360` and `728`: no clipping, no console errors, every section at most 250px tall at `360`.
3. `html_render` with the returned `contentHeight`, at least 80; split a page over 2000px into several renders. A revision renders only the changed items.

## Rules

- **Bare headers.** `<h2><b>N</b>Title</h2>`: the next thread number and a short title. No subtitles, sizes or `Mockup` labels; mockups are the default.
- **Keyboard-safe.** Each section fits about 250px at 360px wide, so it stays readable above the Duo keyboard while I type. Split anything taller into more numbered items.
- **Side by side.** Everything is visible at once: no tabs, toggles, carousels or sideways scrolling. Letters `A` / `B` / `C` caption variants of one thing, numbers stack different items or screens vertically, `Before` / `After` caption comparisons. Mark the recommended variant with `.pick`.
- **Plain.** Theme variables only, no outer card or page background. No gradients, shadows, emoji, blue or purple; icons are small inline SVGs in `currentColor`.
- **Said once.** The reply never repeats what the visual shows or asks, so no `A` / `B` / `C` list under it.
- **Screenshots.** Same task, data, viewport and crop on both sides; outline the changed control with `data-mark` (`add`, `chg`, `del`, or none for a tap) in percentages. Clips stay in GFM.

## Stylesheet

`.ui` is a screen at ratio `--r` (phone by default, `style="--r: 16 / 10"` for wide); inside it `.row`, `.btn`, `.ln` (placeholder text line) and `.muted` sketch the UI, or one `<img>` fills it. `.metric` puts Before above After, each bar's width its share of the larger value.

```css
:root {
	--h: 176px;
	--r: 0.56;
}
* {
	box-sizing: border-box;
	margin: 0;
}
section + section {
	margin-top: 12px;
	padding-top: 10px;
	border-top: 1px solid var(--border);
}
h2 {
	margin-bottom: 6px;
	font: 600 13px/18px var(--font-sans);
}
h2 b {
	margin-right: 6px;
	color: var(--muted-foreground);
	font: 600 12px var(--font-mono);
}
.cols {
	display: grid;
	grid-auto-columns: minmax(0, 1fr);
	grid-auto-flow: column;
	gap: 8px;
}
.cap {
	margin-bottom: 4px;
	text-align: center;
	overflow: hidden;
	font: 600 11px/16px var(--font-sans);
	text-overflow: ellipsis;
	white-space: nowrap;
}
.cap b {
	margin-right: 4px;
	font-family: var(--font-mono);
}
.pick .cap b,
.pick .cap {
	color: var(--warning);
}
.before .cap {
	color: var(--destructive);
}
.after .cap {
	color: var(--success);
}
.ui {
	position: relative;
	display: flex;
	flex-direction: column;
	gap: 5px;
	width: min(100%, var(--h) * var(--r));
	aspect-ratio: var(--r);
	margin-inline: auto;
	padding: 7px;
	overflow: hidden;
	border: 1px solid var(--border);
	border-radius: 10px;
	background: var(--card);
	font-size: 9.5px;
	line-height: 1.3;
	overflow-wrap: anywhere;
}
.pick .ui {
	border-color: var(--warning);
}
.ui > img {
	position: absolute;
	inset: 0;
	width: 100%;
	height: 100%;
	object-fit: cover;
}
.ln {
	flex: none;
	height: 5px;
	border-radius: 3px;
	background: var(--border);
}
.row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 5px;
	padding-bottom: 4px;
	border-bottom: 1px solid var(--border);
}
.btn {
	padding: 4px 6px;
	border-radius: 6px;
	background: var(--foreground);
	color: var(--background);
	font-weight: 600;
	text-align: center;
}
.muted {
	color: var(--muted-foreground);
}
[data-mark] {
	position: absolute;
	border-radius: 5px;
	outline: 1.5px dashed var(--foreground);
	outline-offset: -2px;
}
[data-mark='add'] {
	outline-color: var(--success);
}
[data-mark='chg'] {
	outline-color: var(--warning);
}
[data-mark='del'] {
	outline-color: var(--destructive);
}
.metric {
	display: grid;
	grid-template-columns: 44px 1fr;
	align-items: center;
	gap: 4px 6px;
	font: 600 11px var(--font-mono);
}
.metric i {
	height: 8px;
	border-radius: 2px;
	background: var(--destructive);
}
.metric .after {
	background: var(--success);
}
```

## Example

```html
<section>
	<h2><b>1</b>Reconnect</h2>
	<div class="cols">
		<div class="pick">
			<p class="cap"><b>A</b>Inline</p>
			<div class="ui">
				<div class="row"><span>Authentication</span><span class="muted">expired</span></div>
				<div class="btn">Reconnect</div>
			</div>
		</div>
		<div>
			<p class="cap"><b>B</b>Detail sheet</p>
			<div class="ui">
				<div class="row">Worker</div>
				<div class="ln" style="width: 60%"></div>
			</div>
		</div>
	</div>
</section>
<section>
	<h2><b>2</b>Find a save</h2>
	<div class="cols">
		<div class="before">
			<p class="cap">Before</p>
			<div class="ui" style="--r: 382 / 678"><img src="/abs/before.png" alt="Before" /></div>
		</div>
		<div class="after">
			<p class="cap">After</p>
			<div class="ui" style="--r: 382 / 678">
				<img src="/abs/after.png" alt="After" />
				<span data-mark="add" style="left: 6%; top: 4%; width: 88%; height: 9%"></span>
			</div>
		</div>
	</div>
</section>
<section>
	<h2><b>3</b>Tap delay</h2>
	<div class="metric">
		<span>100 ms</span><i style="width: 100%"></i> <span>42 ms</span><i class="after" style="width: 42%"></i>
	</div>
</section>
```
