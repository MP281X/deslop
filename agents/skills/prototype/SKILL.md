---
name: prototype
description: 'Throwaway inline HTML visuals for chat: mockups, variants, flows, diagrams, Before/After screenshots and metric bars, via html_preview and html_render.'
---

# Prototype

Every picture in chat is one throwaway HTML page, made in minutes. Sketch here before any real code or Simulator.

1. Write only the `<section>` blocks and join them after [page.css](page.css), the only template, never changed or added to for one page: `{ printf '<!doctype html><meta charset="utf-8"><style>'; cat ~/.claude/skills/prototype/page.css; printf '</style>'; cat sections.html; } > page.html`. A linked stylesheet does not load.
2. `html_preview` with `path`, dark, at `360` and `728`: nothing clipped, no console errors, each section at most 250px tall, except a recap, and the same `contentHeight` at both, since the phone keeps the first height and leaves the rest blank. If it differs, shorten the text that wraps.
3. `html_render` with that `contentHeight`; split a page over 2000px.

## Rules

- `<h2><b>N</b>Title</h2>` and nothing else as a header.
- Everything visible at once: no tabs, toggles or sideways scrolling. Numbers stack from top to bottom, variants `A` / `B` / `C` and `Before` / `After` sit side by side. Mark your recommendation with `.pick`.
- Say each thing once: what both sides share appears on neither.
- Theme variables only. No gradients, shadows, emojis, blue or purple; icons are small inline SVGs in `currentColor`.
- Mock the screen with its [hardest data](../ui/references/craft.md#prototypes).
- Screenshots: same task, data, viewport and crop on both sides, the changed control outlined with `data-mark` (`add`, `chg`, `del`) in percentages.

## Parts

`.cols` puts at most three variants side by side; `.cap` captions one, a variant with its letter: `<p class="cap"><b>A</b>Inline</p>`. `.ui` is a phone, or a wide screen with `--r: 16 / 10`, as tall as its `.row`, `.btn`, `.ln` and `.muted`, or one `<img>` with the picture's ratio as `--r`. `.metric` puts Before above After. A `<table>` is the recap that ends planning, at most two lines a cell.

```html
<section>
	<h2><b>1</b>Find a save</h2>
	<div class="cols">
		<div class="before">
			<p class="cap">Before</p>
			<div class="ui" style="--r: 382 / 678"><img src="/abs/before.png" alt="Before" /></div>
		</div>
		<div class="after">
			<p class="cap">After</p>
			<div class="ui">
				<div class="row">Search</div>
				<div class="btn">Open</div>
			</div>
		</div>
	</div>
	<div class="metric">
		<span>100 ms</span><i style="width: 100%"></i><span>42 ms</span><i class="after" style="width: 42%"></i>
	</div>
</section>
<section>
	<table>
		<tr>
			<th></th>
			<th>Before</th>
			<th>After</th>
		</tr>
		<tr>
			<td><b>2</b>Delete</td>
			<td>Undo for five seconds</td>
			<td>One question, then gone</td>
		</tr>
	</table>
</section>
```
