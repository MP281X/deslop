# Lint

- Each rule takes its strictest useful form; a real edge case gets `// oxlint-disable-next-line <rule> -- <invariant>`, never a weaker rule, carve-out or config override. Every category is on, so an upgrade turns its new rules on; an off rule gives its reason in `declined.ts`.
- One way everywhere, chosen by its worst case and written out in full, never a shared helper. Rules see syntax, not types. Every message names the single fix. When two forms are equally safe, prefer the one a native rule can fix itself; ours only report.
- Prefer Effect and native Oxlint rules; a custom rule covers what they miss, with one owner per finding. Prove a replacement with the old rule's failing cases.
- Write a rule as `rule([{message, selector, when}])` in its topic's file under `src/rules`, asking about the code through `src/lib/node.ts`; `visitRule` is for a finding no single selector starts.
- Test each rule with `cases/<rule>.txt`: `// file: <path>` starts a source, and the lines ending in `// reported` are exactly those it reports. Beside the rules, test only the manifest, agent-text and stylesheet checks.
- Run `vp run check` and `vp test`. Verify the packed preset with a working suppression and an unused one.
