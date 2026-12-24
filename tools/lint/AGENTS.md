# Lint

- Keep every rule at its strictest useful form; real edge cases use `// oxlint-disable-next-line <rule> -- <invariant>`, never weaker rules, carve-outs or config overrides. All categories stay enabled so upgrades enable new rules; disabled rules state their reason in `declined.ts`.
- One pattern everywhere, chosen for the worst case and written in full (no shared helper). Rules see syntax, not types. Messages name the single fix. Between equally safe forms, pick what a native rule autofixes; custom rules only report.
- Prefer Effect and native Oxlint rules; custom rules fill gaps with one owner per finding. Prove replacements against the old rule's failing cases.
- Write rules as `rule([{message, selector, when}])` under `src/rules/<topic>`, querying AST via `src/lib/node.ts`; use `visitRule` when no single selector starts a finding.
- Test rules in `cases/<rule>.txt`: `// file: <path>` begins a source; lines ending `// reported` are the exact reported lines. Otherwise test only manifest, agent-text and stylesheet checks.
- Run `vp run check` and `vp test`; verify the packed preset with one active and one unused suppression.
