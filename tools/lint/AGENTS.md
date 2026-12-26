# Lint

- Keep every rule at its strictest useful form; real edge cases use `// oxlint-disable-next-line <rule> -- <invariant>`, never weaker rules, carve-outs or config overrides.
- One pattern everywhere, chosen for the worst case and written in full (no shared helper). Messages name the single fix. Between equally safe forms, pick what a native rule autofixes; custom rules only report.
- Prefer Effect and native Oxlint rules; custom rules fill gaps with one owner per finding. Prove replacements against the old rule's failing cases.
- Test rules in `cases/<rule>.txt`; otherwise test only manifest, agent-text, stylesheet and Swift checks.
- Verify the packed preset with one active and one unused suppression.
