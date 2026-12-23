# Craft

## Design system first

A repository's design system (`@deslop/components`, `@dual/ui`) is fixed: compose its tokens and primitives, extend one when a need is new, and never restyle one or invent an off-system value. Craft then means hierarchy, layout, density, copy, states and restraint. Only a standalone page without a design system picks its own palette, type pairing and grid, grounded in its subject.

## Prototypes

1. **History.** Before redesigning a screen, read its merged PRs (`gh pr list --state merged --search "<screen>"`, then each body) and the user's own messages in the planning thread. Don't bring back what they turned down.
2. **Real context.** For an open design question, look at production screens and flows on the target platform with Mobbin (`search_screens`, `search_flows`) and credit what you show. If Mobbin is unavailable, say so; never invent a reference.
3. **Sketch.** For a big choice, draft 2–3 genuinely different directions on the same task and data, plus your pick, as inline HTML mockups ([prototype](../../prototype/SKILL.md)), and iterate there until one is settled; a small fix takes one.
4. **Worst data by default.** A screen's mockups cover it at its hardest: at least hundreds of rows, more when production holds more (count read-only, invent the content), very long and repeated titles, missing images, errors and the empty screen. Stash was approved on 7 notes and holds 241.
5. **Build.** Only the settled direction becomes real UI, in the repository's gallery or app, captured beside its Mobbin reference.

## Restraint

- **One focal point.** Spend boldness on one element per screen; keep the rest quiet.
- **Structure carries meaning.** Borders, dividers, labels and numbers encode real grouping or order, never decoration; number only true sequences.
- **No AI-default tells:** cream and terracotta or near-black and acid-green palettes, identical rounded card grids with soft shadows, tracked all-caps eyebrows over every heading, `A · B · C` meta rows, `WORD — fragment` labels, arrows on buttons, one italic or coloured word in a headline, scattered fade-ups and hover lifts.
- **Typography.** One family, or two clearly distinct ones; prose lines under 80 characters; numbers in tabular figures where they align.
- **Motion.** Only in answer to a user action or for one deliberate focal moment, and never under reduced motion.
- **Floor.** Works at the narrowest supported width, visible keyboard focus, contrast that passes in light and dark, labelled controls.

## Self-critique

Before showing anything, compare each screenshot with the brief twice: first for the task (can the user finish it, is the state right), then for restraint (remove what changes no decision).
