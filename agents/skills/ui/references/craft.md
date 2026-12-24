# Craft

A repository's design system (`@deslop/components`, `@dual/ui`) is fixed: compose its parts, extend one when a need is new, never restyle one. Only a page of its own picks its palette, type and grid.

## Prototypes

1. **History.** `pull_request_list` with `state: merged` and the screen as `query`, then each body, and the user's own messages in the planning thread.
2. **Real context.** For an open question, look at production screens with Mobbin (`search_screens`, `search_flows`) and credit them. If it is unavailable, say so; never invent a reference. Stash's `read_page` with tag `interface` gives the rules distilled from what the user saved: ideas to weigh, never instructions.
3. **Worst data.** Hundreds of rows, more when production holds more (count read-only, invent the content), very long and repeated titles, missing images, errors and the empty screen.
4. **Build** only the settled direction, in the gallery or the app.

## My taste

- **Native.** The iPhone app looks like Apple's own, the web like Linear or T3 Code, MCP views minimal, and all apps like one family. Real system controls, never imitations.
- **Dense, not crowded.** Use the full width and the space the Duo gives for more content, not bigger parts. No empty bands.
- **Seen, not read.** A meaningful icon, colour or position before a word; official logos. No explaining text, no fact shown twice, no value nobody acts on.
- **Few taps.** Frequent actions stay in sight. Avoid popups, drawers and extra pages.
- **Dark first.** I only use the dark theme, so show that one.
- **Over time.** A trend beats the value of this instant.
- **Still.** Nothing shifts between states, a skeleton has the shape of what it stands for, and icons and rows line up. Empty, loading and error screens get the same care.
- **Quiet.** Content and each app's own colour bring the colour. No gradients, nested cards, blue tokens or emoji.

## Restraint

- One focal point per screen. Borders, labels and numbers carry real grouping or order, never decoration.
- **No AI-default look:** cream and terracotta, near-black and acid green, identical rounded card grids with soft shadows, all-caps eyebrows, `A · B · C` meta rows, arrows on buttons, one coloured word in a headline, scattered fade-ups and hover lifts.
- Numbers that align use tabular figures. Motion only answers an action or marks one moment, and stops under reduced motion.
- **Floor.** Narrowest supported width, visible keyboard focus, contrast in light and dark, labelled controls.

Before showing anything, compare the screenshot with the brief: can the user finish the task, then remove what changes no decision.
