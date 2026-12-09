---
name: overhaul
description: 'Load when he asks to overhaul, deslop or ambitiously refactor a whole repository or several apps at once: rules, code, UI, Effect use, pipeline and agent text.'
---

# Overhaul

Turn many small findings into a few stacked layers, lint rules before code. The bar is strict: every rule family at zero findings, `vp run check` and `vp run test` green, and every walk unchanged.

- **Baseline first:** record non-test source lines and branch tokens per area (apps, packages, tools), test count and runtime, and web first-load and precache bytes per app; rerun the same commands for the PR's after numbers.
- **Inspiration:** search his Stash notes (`engineering`, `agent`, `effect`), any X posts he shared, and Effect-heavy repositories (T3 Code, opencode, executor)—read to learn, never to copy.
- **Intent:** root and app `AGENTS.md` are settled; drop findings that contradict them rather than asking.
- **Readers:** launch read-only readers (one per area and lens, in homogeneous waves—overhauls are the exception to the three-delegate cap), each writing numbered findings to a file (`file:line`, harm, frequency, fix, confidence) and returning path + count + top three. Lenses: unencoded rules; code Effect, Vite+ or a dependency already provides; dead code and boundaries; casts and `unknown`; absent values; duplicate ways to do one job; state machines hidden in flags; SQL indexes and N+1 queries; missing or hollow tests; web bundle weight; agent text that restates code or changes nothing. Have one cheap reducer child verify cited lines and drop duplicates or by-design findings before making cards.
- **Layers, in order:** repo and configs, lint rules, code matching those rules (one layer per rule touching many sites), UI, replacing custom code with Effect, pipeline and agent text.
- **Rules before code.** Assign one rule family per delegate (using the complex-code model from `pair.md`) editing only `tools/lint` under its `AGENTS.md`, then run `vp run fix` across the repo in a separate commit. Narrow any rule that breaks type-checking on valid code instead of suppressing it. Fix one area by hand before fanning out residue: when two rules conflict (e.g. an inlined helper crossing the complexity cap), resolve it in the lint package rather than exporting, adding a config exception or splitting a file.
- **Residue** fans out by area on disjoint paths in this checkout (complex-code model for shared packages, scoped-edit or swarm model for apps), each filtering `vp run check` to its paths; then run `vp run fix`, `vp run check` and `vp run test` from the root.
- **Subtract before adding:** delete pass-throughs, duplicates and dead code before reorganizing; revert any diff that doesn't reduce what a reader has to hold in mind.
