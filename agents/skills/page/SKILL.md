---
name: page
description: 'Answers the user with a page. Load before any reply longer than one line: numbers, what changed, a plan, options, an explanation. Also reads pasted answers like "12 after" or "14 drawing 366:…".'
---

# Page

Replies longer than one line are one page: sketched in minutes to show direction, not pixel-exact.

1. Build and check with the thread's next free number:

   ```bash
   node ~/.claude/skills/page/build.js <scratch>/page.html --from 12 <<'HTML'
   <h1>Late trains show the new time</h1>
   <h2>The ride on the first screen</h2>
   <p>Trips still shows the time you booked when the train is late.</p>
   <before><screen name="Trips, first screen"><tile label="Arrives">11:00</tile><row>London <small class="no">Late</small></row></screen></before>
   <after><screen name="Trips, first screen"><tile label="Arrives" new>11:40</tile><row>London <small class="yes">+40</small></row></screen></after>
   HTML
   ```

   Prints fixes needed, or `height`, folded/open/desktop previews, and next free number. Inspect the open preview (user's primary view).

2. Call `html_render` with `path` and `height`. Skip `html_preview` (build checks all widths).

## Blocks

Each `<h2>` opens a numbered block. Follow with one `<p>` stating what this is and where the user sees it, standalone. Then show the thing itself, never a list of coloured words:

- **Screen:** real screenshot `<img src="/abs/path.png" mark="5 80 70 12">` (`mark`: left top width height %). Only if nonexistent, sketch: `<screen name="App, place">` with `<tile label="Arrives">11:40</tile>` and `<row>London <small>Gate 9</small></row>`; `<div class="two">` pairs two.
- **Files:** `<tree>`, one path per line, 2-space indent per folder, `+`/`-` before the path, remark after two spaces.
- **Flow:** `<step icon="train">Railway</step>`, arrow-joined. Build lists icons.
- **Numbers:** `<bar name="Open" old="1.9 s" new="0.6 s">` or `value` alone (the same unit shares a scale). `<chart old="10 14 9" new="6 7 5">` draws lines.
- **Timeline:** `<track name="Rule" on="0-30 45-100" bad="31 44">`, percent left-to-right, red dot at each `bad`.
- **Text** changes (messages, rules): `<pre>` with exact text.

Wrappers:

- `<before>`, `<after>`: comparison, After preselected.
- `<choice name="Whole trip" pick>`: side-by-side variants, auto-lettered, pick first. Use `<h2 ask>` when only the user knows (nothing picked).
- `<h2 approve>Alert 4 people</h2>`: one `approve` item with button; one `<row>` each for exact target, audience, timing, reversibility.
- `<proceed>`: adds "Copy and proceed" when all points are settled.
- `<note bad>Not tested on iPhone</note>`: what is left or wrong, under a picture.
- `new` marks changes, `bad` marks faults (tile/row/step). Green=you, yellow=user, red=wrong.

## Rules

- Show all at once: no tabs, toggles or collapsed sections. Build rejects >2000px: cut content or split across turns.
- Edit content only; never alter page layout, colours or tags.
- Titles: 1–4 words. No repetition; omit what Before and After share.
- Questions stand alone: use the user's names, not internal shorthand.
- Sketch with hardest real data; comparisons share task, data and crop.
- Custom HTML: theme variables only; no gradients, shadows, animations, large text or wrapper cards.

## Reading the answer

`12 after`, `13 A, C`, `approve 15` name blocks/picks. `14 drawing 366:…` is Pencil ink: feed the pasted answer to its page and inspect output images before replying.

```bash
node ~/.claude/skills/page/build.js <scratch>/page.html --ink <<'ANSWER'
14 drawing 366:HiFNKmVzDeT4m8UvlKyVV
ANSWER
```
