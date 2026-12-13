# Lint

- Each rule is its strictest useful form. A real edge case gets a next-line disable naming its one rule and why, `// oxlint-disable-next-line <rule> -- <why>`, never a weaker rule, an accepted form carved out for it or a config override. Name the concrete invariant each exception protects. Judge the rule by the mistakes it catches and the cost of the exceptions. Five justified exceptions can be worth 95 catches. There is no quota.
- One way everywhere, chosen by its worst case. Standardize the idiom written out in full, never a shared helper. Rules are syntactic (oxlint's JS plugins get no type information), and every lint message names the single fix. When two ways each fit half the cases, one wins anyway. Prefer the form a rule can autofix: when two forms are close in readability and safety, the one the linter can rewrite mechanically wins; never pick a worse form only because it is fixable.
- Keep severities and file overrides in the shared Oxlint preset. Prefer Effect and native Oxlint rules. Keep custom rules for uncovered behavior or safe fixes. Give each finding one owner. The shared tsconfig sets compiler options and Effect analysis parameters.
- Use `vp run fix` and `vp run check`. For the combined typed pass alone, use `vp run lint`. Check the packed preset with the same CLI flags, including a working suppression and an unused one.
- Every rule of every enabled plugin, and every Effect rule, is listed on or off; an off rule carries its reason in `declined.ts`.
- A custom rule accepts the intended forms; its accepted examples and fixes pass the whole preset, and repeated fixes reach a fixed point. Prove a replacement with the old rule's failing cases.
- Test only custom rules and the inventory.
