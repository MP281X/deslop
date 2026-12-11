# Manual T3 prototypes

Neither workflow starts an agent, changes a PR or runs on a schedule. T3 loads the TypeScript files from its workflows directory, not this checkout. Use a fresh key for a new comparison or stack revision; repeating a key returns the existing run.

- **stack-checks:** `t3 workflow start stack-checks --key <revision> --input '<layers>'`. Supply a bottom-first JSON array of `{number, head}` with full commit SHAs. Waits for host checks, then rechecks heads, bases, Verify and the top Fingerprint. A passing snapshot is not merge approval: a skipped Simulator matrix alone cannot prove cache hits.
- **duo-compare:** `t3 workflow start duo-compare --key <comparison> --input '<baseline>'`, then `t3 workflow signal '<candidate>' --run <id> --wait candidate`. Both batches use the [same fields](duo-compare.ts). Include hardware or Simulator, OS and build mode in `device`; name the gesture and usable end state in `journey`. Supply completed timings only in `ms`, count interruptions separately. Reports the median and, from 20 completions, nearest-rank p95.

Read results with `t3 workflow show <id> --json`.
