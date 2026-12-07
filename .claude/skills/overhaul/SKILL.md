---
name: overhaul
description: 'Load when he asks to overhaul, deslop or ambitiously refactor a whole repository or several apps at once: rules, code, UI, Effect use, pipeline and agent text.'
---

# Overhaul

Many small findings become a few stacked layers, rules before code. The target is extreme, the invariant unbreakable: every rule family at zero findings, `vp run check` and `vp run test` green, every walk unchanged.

- **Baseline first**: non-test source lines and branch tokens per area (apps, packages, tools), test count and time, web first-load and precache bytes per app; the same commands give the PR's after numbers.
- **Inspiration**: his Stash notes (search `engineering`, `agent`, `effect`), the X posts he sent, and Effect-heavy repositories (T3 Code, opencode, executor), read to learn, never to copy.
- **Intent**: root and app `AGENTS.md` are settled; a finding against them is dropped, not asked.
- **Readers**, read-only, one per area and lens, all at once (an overhaul is the exception to three delegates or fewer), each writing numbered findings to a file as it goes (`file:line`, harm, how often, fix, confidence). Lenses: rules not yet encoded; code Effect, Vite+ or a dependency already ships; dead code and boundaries; casts and `unknown`; absent values; more than one way for a job; statecharts hidden in flags; SQL indexes and N+1; tests that prove nothing or are missing; web weight; agent text that restates code or changes nothing.
- **Layers**, in order: repo and configs, lint rules, code to the rules (a layer per rule that reaches thousands of sites), UI, Effect instead of our code, pipeline and agent text.
- **Rules before code.** One rule family per Opus delegate, editing only the lint package under its `AGENTS.md`; then `vp run fix` across the repo, committed apart from the rule. A rule that breaks type checks on real code is narrowed, not suppressed. Before the residue, fix one area by hand: where one rule's fix is another's finding (an inlined helper over the complexity cap), settle it in the lint package, never by exporting, a config exception or a new file.
- **Residue** goes by area to delegates on separate paths in this checkout, Opus for shared packages and Sonnet for apps, each filtering `vp run check` to its paths; then fix, check and test from the root.
- **Subtract before adding**: delete pass-throughs, duplicates and dead code before splitting or moving anything; a diff that doesn't lower what a reader must hold is reverted.
