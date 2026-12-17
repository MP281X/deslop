# Duo HTML Shell

Write direct semantic HTML/SVG inside a thin [duo.css](duo.css) shell. Bundle with `build.py` from this skill’s `references/` directory (works in any repository; inlines `duo.css`, optional repo design-system CSS when `packages/components/src/web/system.css` exists, and local PNG/MP4/WOFF2 media):

```sh
python3 <visuals-skill>/references/build.py /tmp/page.html /tmp/after.png /tmp/before.png --out /tmp/page.bundled.html
```

Never overwrite an earlier approved `--out` path — pick a new filename on revisions.

## Structure rules

- **One integer per row.** Put each numbered decision or section in its own `<section data-section="N">` with `<header><b>N</b><h2>Title</h2><small>Context</small></header>`. Never put two numbers on one row and never use `17a/17b` sub-letters; use `A` / `B` / `C` (`data-choice="A"`) only for variants inside a row.
- **Side-by-side scroll (flat height).** Use `.cols-2` or `.cols-3` — columns stay side-by-side across all widths with horizontal scroll and `14px` bottom scrollbar clearance, so T3’s `520`/`640` mobile height buckets never create empty black space.
- **Marks.** Add `data-mark="add|chg|del|tap"` (green added, amber changed, red removed, blue tapped) on the changed element; add `data-inset` if the outline would clip.
- **Locked video ratio.** Always wrap `<video>` in `<div class="vid-box" style="--r: 1440 / 440">` so playback never flickers or resizes the page.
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
					<div class="draw"><!-- real app markup / ui-* classes with data-mark="tap" --></div>
				</div>
				<div data-step="2">
					<div class="step"><b>2</b> Connected in place</div>
					<div class="draw"><!-- post-action state with data-mark="add" --></div>
				</div>
			</div>
		</div>
		<div class="col" data-choice="B">
			<div class="cap"><b>B</b> Row opens detail · 2 taps</div>
			<div class="frame">
				<div data-step="1">
					<div class="step"><b>1</b> Tap row</div>
					<div class="draw"><!-- variant B step 1 --></div>
				</div>
				<div data-step="2">
					<div class="step"><b>2</b> Return to list</div>
					<div class="draw"><!-- variant B step 2 --></div>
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
				<div class="shot" style="--r: 669 / 420"><img src="after.png" alt="After" /></div>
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
				<div class="shot" style="--r: 669 / 420"><img src="before.png" alt="Before" /></div>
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

## Accepted frames

Reuse an exact clean screenshot when available. Otherwise extract one approved frame (add `--step S` for multi-step journeys) without marks or chrome from the approved Duo HTML at its reviewed width:

```sh
python3 <visuals-skill>/references/build.py /tmp/page.bundled.html --frame 1 A --step 2 --viewport 728
```

Preview the extracted HTML at the target width, verify the PNG matches the approved state, and send only the inspected PNG to the main thread.
