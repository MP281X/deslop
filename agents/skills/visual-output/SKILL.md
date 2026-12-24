---
name: visual-output
description: 'Load before any reply longer than one line: a plan, options, what changed, numbers, an explanation. Also reads pasted answers like "12 after" or "14 drawing 366:…".'
---

# Visual output

Write plain HTML after `frame.html`, which brings the style, the picking, the Pencil and the Copy button:

```bash
cat ~/.claude/skills/visual-output/frame.html - > <scratch>/reply.html <<'HTML'
<h1>Late trains show the new time</h1>
<h2>12 First screen</h2>
<p>Trips still shows the time you booked when the train is late.</p>
<before><img src="/abs/before.png"></before>
<after><img src="/abs/after.png"></after>
<h2>13 Where the delay goes</h2>
<p>The same row on the first screen, drawn two ways.</p>
<choice name="Beside the time" pick><svg viewBox="0 0 280 60">…</svg></choice>
<choice name="Under it"><svg viewBox="0 0 280 60">…</svg></choice>
HTML
```

Then `html_preview` it at width 630, the user's open phone, look, and `html_render` it.

- Each `<h2>` is a point: the thread's next number, a short title, one sentence for someone who read nothing else, then the thing itself. A real screenshot if the screen exists, else an SVG sketch; a table for numbers, `<pre>` for files or exact text. `<ins>` is green, `<del>` red.
- `<before>`, `<after>` and `<choice>` go straight under the sentence and can be tapped. `<h2 ask>` when only the user knows the answer, so nothing is picked.
- `<h2 approve>` adds an Approve button for one `approve` item. `<proceed>` at the end adds "Copy and proceed", once everything is settled.
- Use real data. Before sketching a screen, look at similar apps on Mobbin.

## Reading an answer

`12 after` and `13 A` are picks. For `14 drawing 366:…`, preview the same page with the ink on it, 16 wider than the drawing (here 382):

```bash
cat <scratch>/reply.html - > <scratch>/ink.html <<< '<ink>14 drawing 366:HiFNKmVz</ink>'
```
