---
name: visual-output
description: 'Load before any reply longer than one line, and whenever the user wants to see or change how something could look, move or feel, in 2D or 3D: a prototype, variants, a plan, what changed, numbers. Also explains answers like "12 after".'
---

# Visual output

Write plain HTML after `frame.html`, which brings the style. A finger only scrolls it, the Pencil and the mouse reach `data-live` parts:

```bash
cat ~/.claude/skills/visual-output/frame.html - > <scratch>/reply.html <<'HTML'
<h1>Late trains show the new time</h1>
<h2>12 First screen</h2>
<p>Trips still shows the time you booked when the train is late.</p>
<before><img src="/abs/before.png"></before>
<after><img src="/abs/after.png"></after>
<h2 ask>13 Where the delay goes</h2>
<choice name="Beside the time">any HTML, CSS, SVG or script</choice>
<choice name="Under it">…</choice>
HTML
```

Then `html_preview` it at width 630, the user's open phone, look, and `html_render` it.

- Each `<h2>` is a point: the thread's next number, a short title, one sentence for someone who read nothing else, then the thing itself: a real screenshot or a drawing; a table for numbers, `<pre>` for files or exact text. `<ins>` is green, `<del>` red.
- `<before>`, `<after>` and `<choice>` go straight under the sentence. `pick` on a choice marks yours; `<h2 ask>` when only the user knows the answer, so nothing is picked.
- `<h2 approve>` shows the `approve` word an item needs.
- Show rather than explain: an example, a picture, a flow. Short, technical words with one meaning.

## Brief

When nothing is open, the page is only this card. With more PRs, show one page with every card, and `html_preview` each card alone for its thread. The user and the implementation thread see the same picture of it:

```html
<brief>
	<h3>Goal</h3>
	<p>Between two journeys, the Trips home shows the next one instead of an empty screen.</p>
	<h3>Done when</h3>
	<p>With a trip booked, home shows it and the days left.</p>
	<p>During a journey nothing changes.</p>
	<h3>What they have in mind</h3>
	<p>Rough prototypes of the goal. Take the idea, don't copy them.</p>
	<div>
		<figure>
			<img src="/abs/a.png" />
			<figcaption>Liked: the map and the tilted line</figcaption>
		</figure>
		<figure>
			<img src="/abs/b.png" />
			<figcaption>Turned down</figcaption>
		</figure>
	</div>
	<h3 no>Don't</h3>
	<p>A departure board: it shows other people's trains.</p>
</brief>
```

## Prototype

A picture the user reacts to, thrown away once the direction is settled. It must be good enough to want: a crude one is turned down for its drawing and says nothing about the idea. They wait for it, so start drawing within 15 seconds, with no app code, build, tests or web research. Never answer with a description.

1. Choose 4 ideas they would really keep, each showing something the others don't: another content, another way to use it, another place to start. Not one idea in four styles, and nothing odd for its own sake.
2. Write `<scratch>/<round>/brief.md`: what it is and what is wrong today, the finish they expect, what they liked and turned down so far, then the ideas, numbered, two sentences each with what is seen. If the screen exists, its picture lies beside it and is named.
3. Run `quota`, then in one message one `delegate_task` per idea to the advisor model of the subscription it names: "Number 3. Do ~/.claude/skills/visual-output/references/draw.md with the brief <scratch>/<round>/brief.md", then `~/.claude/skills/visual-output/round <scratch>/<round> 3 "12 What it is"`, which joins the first three into a page. `html_render` it at once, height 900. A flat round takes one to two minutes, 3D three to four.
4. Then start the next 4, on the strongest idea or from another side, and end your turn: they are looking. When a finished drawing wakes you, send the late one with that next round: `round <scratch>/<round> 4 "12 What it is" <scratch>/<next> 3 "13 …"`, and ignore the other notices. One round ahead, no more. When they write, cancel what no longer fits.

The user answers with what is wrong in one and good in another: the next round is 4 ways to the middle ground, with the liked variants beside the brief to start from. What they turned down never comes back.

Still pictures: say in the brief if a flat one must react to the Pencil, with `data-live` on that part. `round` turns 3D into a picture, as live 3D freezes the phone.

**How something feels** can't be judged from a picture. Once they like a look, make the one movement or touch in question as a small thing to play: a page of its own without `frame.html`, one canvas or element with `touch-action: none`, for 3D after `stage.html` with `data-moves` and few, simple shapes. Swipe it in the iPhone simulator's Safari before you `html_render` it.

## Reading an answer

They write in words, or `12 after` and `13 A`. A numbered point they don't mention stays as you marked it.
