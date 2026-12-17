# Duo pages

Write semantic HTML into a page file, prepend [duo.css](duo.css) without reading it, and pass the result by `path`. T3 inlines images referenced by absolute path.

```sh
{ printf '<!doctype html><meta charset="utf-8"><style>'; cat <visuals-skill>/references/duo.css; printf '</style>'; cat page.html; } >duo-1.html
```

Check it with `html_preview` at widths `382` and `728` (no clipping, no console errors), then call `html_render` with the returned `contentHeight`. Write a new file for each revision.

- **One number per row.** Each numbered item is its own `<section>` with `<header><b>N</b><h2>Title</h2><small>context</small></header>`. Variants inside a row are `A` / `B` / `C`.
- **Columns.** `.cols-2` or `.cols-3` keep columns side by side and scroll sideways on narrow screens. Columns are `.col` with `.before`, `.after` or `.pick`, a `.cap` and a `.frame`. Before is always the left column.
- **Marks.** Over a `.shot`, an absolutely positioned `<span data-mark="add|chg|del|tap">` in percentages outlines the changed control (green, amber, red, blue). Add `data-inset` when the outline would clip.
- **No video.** Clips go in GFM.

## Variants and journeys

```html
<section>
	<header>
		<b>1</b>
		<h2>Expired server reconnect</h2>
		<small>382 × 678</small>
	</header>
	<div class="cols-2">
		<div class="col pick">
			<div class="cap"><b>A</b> Inline reconnect · 1 tap <small>Pick</small></div>
			<div class="frame">
				<div>
					<div class="step"><b>1</b> Tap inline action</div>
					<div class="shot" style="--r: 382 / 678">
						<img src="/abs/a-1.png" alt="A step 1" />
						<span data-mark="tap" style="left: 62%; top: 18%; width: 30%; height: 8%"></span>
					</div>
				</div>
				<div>
					<div class="step"><b>2</b> Connected in place</div>
					<div class="shot" style="--r: 382 / 678"><img src="/abs/a-2.png" alt="A step 2" /></div>
				</div>
			</div>
		</div>
		<div class="col">
			<div class="cap"><b>B</b> Row opens detail · 2 taps</div>
			<div class="frame">
				<div>
					<div class="step"><b>1</b> Tap row</div>
					<div class="shot" style="--r: 382 / 678"><img src="/abs/b-1.png" alt="B step 1" /></div>
				</div>
				<div>
					<div class="step"><b>2</b> Reconnect in detail</div>
					<div class="shot" style="--r: 382 / 678"><img src="/abs/b-2.png" alt="B step 2" /></div>
				</div>
			</div>
		</div>
	</div>
</section>
```

## Before and After

Use the same task, data, viewport and crop on both sides. The same shape works for behavior, with a `<p>` in each frame.

```html
<section>
	<header>
		<b>2</b>
		<h2>Find a save</h2>
		<small>382 × 678</small>
	</header>
	<div class="cols-2">
		<div class="col before">
			<div class="cap">Before</div>
			<div class="frame">
				<div class="shot" style="--r: 382 / 678"><img src="/abs/before.png" alt="Before" /></div>
			</div>
		</div>
		<div class="col after">
			<div class="cap">After</div>
			<div class="frame">
				<div class="shot" style="--r: 382 / 678"><img src="/abs/after.png" alt="After" /></div>
			</div>
		</div>
	</div>
</section>
```

## Metrics

```html
<section>
	<header>
		<b>3</b>
		<h2>INP · p75</h2>
		<small>lower is better · −58%</small>
	</header>
	<div class="frame">
		<div class="bar-track">
			<div class="bar-fill" style="width: 82%"></div>
			<span class="val before">100 ms</span>
		</div>
		<div class="bar-track">
			<div class="bar-fill after" style="width: 34%"></div>
			<span class="val after">42 ms</span>
		</div>
	</div>
</section>
```
