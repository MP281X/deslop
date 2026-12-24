---
name: page
description: 'Answers the user with a page. Load before any reply longer than one line: numbers, what changed, a plan, options, an explanation. Also reads pasted answers like "12 after" or "14 drawing 366:…".'
---

# Page

A reply longer than one line is one page. It is sketched in minutes and shows a direction, not an exact copy.

1. Build and check it in one command, with the thread's next free number:

   ```bash
   node ~/.claude/skills/page/build.js <scratch>/page.html --from 12 <<'HTML'
   <h1>Late trains show the new time</h1>
   <h2>The ride on the first screen</h2>
   <p>Trips still shows the time you booked when the train is late.</p>
   <before><screen name="Trips, first screen"><tile label="Arrives">11:00</tile><row>London <small class="no">Late</small></row></screen></before>
   <after><screen name="Trips, first screen"><tile label="Arrives" new>11:40</tile><row>London <small class="yes">+40</small></row></screen></after>
   HTML
   ```

   It prints what to fix, or the `height`, the page folded, open and on the desktop, and the next free number. Look at the open one: the user reads there most.

2. `html_render` with that `path` and `height`. No `html_preview`: the build already checked every width.

## Blocks

Every `<h2>` opens a numbered block. Under it one `<p>` says what this is and where the user meets it, for someone who read nothing else. Then comes a picture of the thing itself, never a list of coloured words:

- **A screen:** the real screenshot, `<img src="/abs/path.png" mark="5 80 70 12">`, where `mark` rings a part (left, top, width, height in percent). Only when it doesn't exist yet, a sketch: `<screen name="App, place">` with `<tile label="Arrives">11:40</tile>` and `<row>London <small>Gate 9</small></row>`; `<div class="two">` puts two side by side.
- **Files:** `<tree>` with a path a line, indented two spaces a folder, `+` or `-` in place of the first space, and a remark after two spaces.
- **What happens:** `<step icon="train">Railway</step>`, joined by arrows. The build lists the icons.
- **Numbers:** `<bar name="Open" old="1.9 s" new="0.6 s">` or `value` alone; bars in a row share one scale. `<chart old="10 14 9" new="6 7 5">` draws lines.
- **When:** `<track name="Rule" on="0-30 45-100" bad="31 44">`, from left to right in percent, with a red dot at each `bad`.
- **Words** that change, such as a message or a rule: `<pre>` with the real text.

Around them:

- `<before>`, `<after>`: two sides, After already picked.
- `<choice name="Whole trip" pick>`: variants side by side, lettered by themselves, your pick first. `<h2 ask>` when only the user can know and nothing is picked.
- `<h2 approve>Alert 4 people</h2>`: one `approve` item with its button. Show the exact target, then who it reaches, when, and whether it can be undone, a `<row>` each.
- `<proceed>`: adds "Copy and proceed", only when every point is settled.
- `new` marks what you changed and `bad` what is wrong, on a tile, row or step. Green is you, yellow is the user, red is wrong.

## Rules

- Everything is visible at once: no tabs, toggles or folded parts. Over 2000px the build refuses: say less, or send the rest next time.
- Never change the page's layout, colours or tags while answering; only its content is yours.
- A title is one to four words, nothing is said twice, and what Before and After share appears on neither.
- A question makes sense without the chat: name things as the user sees them, not by your short name for them.
- Sketch with the hardest real data. Both sides of a comparison have the same task, data and crop.
- Theme variables only for your own HTML. No gradients, shadows, animations, big text or cards around the content.

## Reading the answer

`12 after`, `13 A, C` and `approve 15` name blocks and picks. A line like `14 drawing 366:…` is Pencil ink: pass the pasted answer to the page it came from and look at the pictures it prints before you reply.

```bash
node ~/.claude/skills/page/build.js <scratch>/page.html --ink <<'ANSWER'
14 drawing 366:HiFNKmVzDeT4m8UvlKyVV
ANSWER
```
