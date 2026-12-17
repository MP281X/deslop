# Duo HTML Shell

Write direct semantic HTML/SVG inside the thin [duo.css](duo.css) shell. Wrap the page in one document and reference images by absolute path; `html_preview` and `html_render` inline them:

```sh
{ printf '<!doctype html><meta charset="utf-8"><style>'; cat <visuals-skill>/references/duo.css; printf '</style>'; cat /tmp/page.html; } >/tmp/duo-1.html
```

Never overwrite an approved page — write a new filename on revisions.

## Structure rules

- **One integer per row.** Put each numbered decision or section in its own `<section data-section="N">` with `<header><b>N</b><h2>Title</h2><small>Context</small></header>`. Never put two numbers on one row and never use `17a/17b` sub-letters; use `A` / `B` / `C` (`data-choice="A"`) only for variants inside a row.
- **Side-by-side scroll (flat height).** Use `.cols-2` or `.cols-3` — columns stay side-by-side across all widths with horizontal scroll and `14px` bottom scrollbar clearance, so T3’s `520`/`640` mobile height buckets never create empty black space.
- **Marks.** Over a `.shot`, place an absolutely positioned `<span data-mark="add|chg|del|tap">` (green added, amber changed, red removed, blue tapped) in percentages around the changed control; add `data-inset` if the outline would clip.
- **No video.** Duo HTML shows stills; Before/After clips go in GFM as `![](abs/path.mp4)`.
- **Theme chrome only.** Use T3 theme variables (`--foreground`, `--muted-foreground`, `--card`, `--secondary`, `--border`, `--success`, `--warning`, `--destructive`). No provenance, tabs, forms or autoplay.

## Copy-paste patterns

### 1. UI prototype variants & multi-step journeys

```html
<section data-section="1">
	<header>
		<b>1</b>
		<h2>Expired server reconnect</h2>
		<small>Mockup</small>
	</header>
	<div class="cols-2">
		<div class="col pick" data-choice="A">
			<div class="cap"><b>A</b> Inline reconnect · 1 tap <small>Pick</small></div>
			<div class="frame">
				<div data-step="1">
					<div class="step"><b>1</b> Tap inline action</div>
					<div class="shot" style="--r: 382 / 678">
						<img src="/abs/a-1.png" alt="A step 1" /><span
							data-mark="tap"
							style="position: absolute; left: 62%; top: 18%; width: 30%; height: 8%"
						></span>
					</div>
				</div>
				<div data-step="2">
					<div class="step"><b>2</b> Connected in place</div>
					<div class="shot" style="--r: 382 / 678"><img src="/abs/a-2.png" alt="A step 2" /></div>
				</div>
			</div>
		</div>
		<div class="col" data-choice="B">
			<div class="cap"><b>B</b> Row opens detail · 2 taps</div>
			<div class="frame">
				<div data-step="1">
					<div class="step"><b>1</b> Tap row</div>
					<div class="shot" style="--r: 382 / 678"><img src="/abs/b-1.png" alt="B step 1" /></div>
				</div>
				<div data-step="2">
					<div class="step"><b>2</b> Return to list</div>
					<div class="shot" style="--r: 382 / 678"><img src="/abs/b-2.png" alt="B step 2" /></div>
				</div>
			</div>
		</div>
	</div>
</section>
```

### 2. Cropped Before & After captures (After first)

```html
<section data-section="2">
	<header>
		<b>2</b>
		<h2>Find a save</h2>
		<small>382 × 678</small>
	</header>
	<div class="cols-2">
		<div class="col after" data-choice="After">
			<div class="cap">
				<svg
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2.2"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<path d="M4 13l5 5L20 6" />
				</svg>
				After
			</div>
			<div class="frame">
				<div class="shot" style="--r: 669 / 420"><img src="/abs/after.png" alt="After" /></div>
			</div>
		</div>
		<div class="col before" data-choice="Before">
			<div class="cap">
				<svg
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2.2"
					stroke-linecap="round"
					stroke-linejoin="round"
				>
					<path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
					<path d="M3 3v5h5" />
				</svg>
				Before
			</div>
			<div class="frame">
				<div class="shot" style="--r: 669 / 420"><img src="/abs/before.png" alt="Before" /></div>
			</div>
		</div>
	</div>
</section>
```

### 3. Multi-metric bars & behavior transcripts

```html
<section data-section="3">
	<header>
		<b>3</b>
		<h2>Latency · p75</h2>
		<small>Lower is better</small>
	</header>
	<div class="frame bars">
		<div>
			<div class="bar-top"><span>INP</span><span class="val after">-58%</span></div>
			<div class="bar-track">
				<div class="bar-fill after" style="width: 34%"></div>
				<span class="val after">42 ms</span>
			</div>
			<div class="bar-track">
				<div class="bar-fill before" style="width: 82%"></div>
				<span class="val before">100 ms</span>
			</div>
		</div>
	</div>
</section>
```

Preview with `html_preview` at `382`, `520` and `728` (verify flat height across mobile buckets and zero clipping/console errors), then pass `contentHeight` to `html_render`. Never restate the visual in prose below it.
