# Lint

- Each rule takes its strictest useful form; a real edge case gets `// oxlint-disable-next-line <rule> -- <invariant>`, never a weaker rule, carve-out or config override.
- One way everywhere, chosen by its worst case and written out in full, never a shared helper. Rules see syntax, not types. Every message names the single fix. When two forms are equally safe, prefer the one it can fix itself.
- Prefer Effect and native Oxlint rules; a custom rule covers what they miss, with one owner per finding. Prove a replacement with the old rule's failing cases.
- Run `vp run check` and `vp test`. Verify the packed preset with a working suppression and an unused one.
- Test only custom rules, manifest checks and the rule inventory.
