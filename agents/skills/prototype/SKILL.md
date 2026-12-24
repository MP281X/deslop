---
name: prototype
description: 'The page every chat reply longer than one line is: Before/After, options to pick, sketches, numbers, charts, flows, approvals and questions, written as plain HTML, checked by build.js and shown with html_render. Also reads the answer and the Pencil drawings copied from it.'
---

# Prototype

A reply longer than one line is one page. It is sketched in minutes and shows a direction, not an exact copy.

1. Build and check it in one command, with the thread's next free number:

   ```bash
   node ~/.claude/skills/prototype/build.js <scratch>/page.html --from 12 <<'HTML'
   <h1>Late trains show the new time</h1>
   <h2>Trips</h2>
   <before><tile label="Arrives">11:00</tile><row>London <small class="no">Late</small></row></before>
   <after><tile label="Arrives" new>11:40</tile><row new>London <small class="yes">+40</small></row></after>
   HTML
   ```

   It prints what to fix, or the `height`, a phone picture and the next free number. Look at the picture.

2. `html_render` with that `path` and `height`. No `html_preview`: the build already checked both widths.

## Tags

Every `<h2>` opens a numbered block. Use the two or three a reply needs; plain HTML, inline SVG and `<img src="/abs/path.png">` work inside any of them.

- `<before>`, `<after>`: two sides I can pick from, After already picked.
- `<choice name="Whole trip" pick>`: variants side by side, lettered by themselves, `pick` on yours, your pick first. `<h2 ask>` when only I can know the answer and nothing is picked.
- `<tile label="Arrives">11:40</tile>`, `<row>London <small>Gate 9</small></row>`: the pieces of a sketched screen. `<div class="two">` puts two side by side, `<div class="big">` makes a tile's value bigger.
- `<bar name="Open" old="1.9 s" new="0.6 s">`, or `value` alone; bars in a row share one scale. `<chart old="10 14 9" new="6 7 5">` draws lines.
- `<step icon="train">Railway</step>`: steps in a row are joined by arrows. The build lists the icons.
- `<note bad>Not tested on iPhone</note>`: a short list of what is left or wrong.
- `<h2 approve>Alert 4 people</h2>`: one `approve` item with its Approve button; show the exact target, then a `<row>To <small>Anna, Luca</small></row>` each for who it reaches, when, and whether it can be undone.
- `<proceed>`: adds "Copy and proceed", only when every point is settled and `proceed` is the next step.

`new` on a tile, row or step marks what you changed, `bad` what is wrong. The colours are fixed: green is you, yellow is me, red is wrong.

## Rules

- Everything visible at once: no tabs, toggles or folded parts. The build refuses a page over 2000px: say less, or send the rest next time.
- Never change the page's layout, colours or tags while answering; only its content is yours.
- As few words as possible: show it instead, a title is one to four words, and nothing is said twice: what Before and After share appears on neither.
- Real, [hardest data](../ui/references/craft.md#prototypes) in sketches. Screenshots have the same task, data, viewport and crop on both sides.
- A question is a picture of each answer that makes sense without the chat.
- Theme variables only for your own HTML. No gradients, shadows, animations, big text or cards around the content.

## Reading the answer

`12 after`, `13 A, C` and `approve 15` name blocks and picks. A line like `14 drawing 366:…` is Pencil ink: pass the pasted answer to the page it came from and look at the pictures it prints before you reply.

```bash
node ~/.claude/skills/prototype/build.js <scratch>/page.html --ink <<'ANSWER'
14 drawing 366:HiFNKmVzDeT4m8UvlKyVV
ANSWER
```
