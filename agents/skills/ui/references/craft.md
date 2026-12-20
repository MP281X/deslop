# Craft

## Design system first

Where the repository has a design system (`@deslop/components`, `@dual/ui`), its tokens, colours, type scale, spacing and primitives are fixed: compose them, extend a primitive when a need is new, and never restyle one or invent an off-system value. Craft then means hierarchy, layout, density, copy, states and restraint. Only a standalone page without a design system picks its own palette, type pairing and grid, grounded in its subject.

## Prototypes

1. **Real context.** Before prototyping, look at production screens and flows on the target platform with Mobbin (`search_screens`, `search_flows`) and credit what you show. If Mobbin is unavailable, say so; never invent a reference.
2. **Sketch.** Draft 2–3 genuinely different directions on the same task and data, plus your pick, as inline HTML mockups ([prototype](../../prototype/SKILL.md)), and iterate there until one is settled.
3. **Build.** Only the settled direction becomes real UI: compose the design system's primitives in the repository's gallery or app, then capture it in the preview browser or Simulator beside its Mobbin reference.
4. **Hard case.** Use realistic volume, repeated names, long values, empty and failed states. Cut chrome that changes no decision.

## Restraint

- **One focal point.** Spend boldness on one element per screen; keep the rest quiet.
- **Structure carries meaning.** Borders, dividers, labels and numbers encode real grouping or order, never decoration; number only true sequences.
- **No AI-default tells:** cream and terracotta or near-black and acid-green palettes, identical rounded card grids with soft shadows, tracked all-caps eyebrows over every heading, `A · B · C` meta rows, `WORD — fragment` labels, arrows on buttons, one italic or coloured word in a headline, scattered fade-ups and hover lifts.
- **Typography.** One family, or two clearly distinct ones; prose lines under 80 characters; numbers in tabular figures where they align.
- **Motion.** Only in answer to a user action or for one deliberate focal moment, and never under reduced motion.
- **Floor.** Works at the narrowest supported width, visible keyboard focus, contrast that passes in light and dark, labelled controls.

## Self-critique

Before showing anything, compare each screenshot with the brief twice: first for the task (can the user finish it, is the state right), then for restraint (remove at least one element that changes no decision).
