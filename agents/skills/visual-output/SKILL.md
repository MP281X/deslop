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
<h2>13 Where the delay goes</h2>
<choice name="Beside the time" pick>any HTML, CSS or SVG</choice>
<choice name="Under it">…</choice>
<h2 approve>14 Delete the old dumps</h2>
<brief><h3>Goal</h3><p>…</p><div><figure><img src="/abs/a.png"><figcaption>Liked: the map</figcaption></figure></div><h3 no>Don't</h3><p>…</p></brief>
HTML
```

`html_preview` it at width 630, look, `html_render` it.

- Each `<h2>`: the thread's next number, a title, one sentence for someone who read nothing else, then the thing itself: screenshot, drawing, table, exact text in `<pre>`.
- `pick` marks yours and stands if they don't mention it. None where only taste decides.
- Open questions come back on the next page under their old number.
- Briefs share a page with nothing else.
- Clips don't play in a page: `| Before | After |` table in the reply.

## Prototype

The first page takes under 2 minutes, 4 in 3D, or they leave; a crude drawing is turned down whatever its idea. So take one look at the code or a picture at hand, then draw: no device, no research.

1. Four ideas they could really keep, sharing at most one trait, one of them far past the request. Nothing they turned down.
2. `<scratch>/<round>/brief.md`, at most 200 words: what it is, what is wrong today, the finish they expect, what they liked, pictures by path, then the ideas, numbered, two sentences each on what is seen.
3. One advisor subagent per idea, all at once in the background: "Draw idea 2 of <scratch>/<round>/brief.md as the `visual-output` skill says."
4. `html_render` the first three at height 900, without touching them up:

   ```bash
   cd <scratch>/<round>
   until set -- $(grep -ls '</choice>' [1-4].html) && [ $# -ge 3 ] || [ $((n += 1)) -gt 240 ]; do sleep 1; done
   { cat ~/.claude/skills/visual-output/frame.html; echo '<h2>12 Title</h2>'; cat "$@"; } > page.html
   ```

5. While they look, start the next four, one round ahead at most, from the strongest idea; the late drawing joins them. If they answer with what is good in one and wrong in another, cancel those and draw four ways to the middle ground.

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

In 3D, this in place of the `<div>`. Write it elsewhere, run `~/.claude/skills/visual-output/still` on it, as live scenes freeze the phone, then move it beside the brief:

```html
<canvas data-stage="s2" style="width:320px;height:430px"></canvas>
<script>
	stage('s2', ({THREE, scene, camera, turn}) => {})
</script>
```

Lights go in `scene`, shapes in `turn`, y is up; shadows and a faint room light are there. One strong silhouette, near, middle and far, warm against cold light, many small uneven details, nothing floating, no bare boxes.
