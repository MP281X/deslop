# Deslop

One developer, one user. Break routes, RPCs, keys and stored shapes rather than keeping aliases or redirects.

- **Conventions.** Apply patterns to all apps and generators and enforce them in static analysis (see [lint rules](tools/lint/AGENTS.md)). Decode external data into usable domain values. Preserve inference and prefer Effect modules over local wrappers.
- **Data.** Change service tables only through a new numbered migration in that service. Use library migrations for library tables. Run on a production copy (`sqlite3 -readonly` `.backup`) and compare row counts. Narrowing a stored schema, including JSON, also requires a migration and decoding every affected row on that copy. Non-SQL data is disposable.
- **Access.** Only Gateway identifies callers, by tailnet device or GitHub sign-in.
- **Dependencies.** Ask before adding one. Use `latest` except existing pins. No patches, forks, AI wrapper packages, stdio bridges, containers or OpenTelemetry Collectors.
- **Apps.** Share one Effect model between web and iPhone. An app is a server and any mix of a web page, an iPhone app and MCP tools with their view. A part exists when its files are there and then follows every rule of that part; without it, nothing is asked of the app. Never name an app as an exception. Keep private documents, credentials and visitor details out of model context. Use native Liquid Glass controls on iPhone and compose `@deslop/components` on web — extend [web](packages/components/src/web) and [shared](packages/components/src/shared) instead of app-local markup or styles (no blue; `@deslop/lint/design-scale` and `deslop-lint styles` enforce tokens and scale; preview with `vp run --filter @deslop/components gallery`, reference screens [wide](packages/components/src/gallery/wide.png) and [folded](packages/components/src/gallery/folded.png)). Design for one hand folded and extra context open, preserving selection, scroll, focus and pending work across folds. Ship native updates through TestFlight only, never EAS.
- **Generators.** Use `vp create app -- --name <name>` (with `--part web|iphone|mcp`, repeated, for fewer than all) or `vp create package -- --name <name>` instead of copying. After generator changes create and build both.

## Proof

- **Tests.** Our own logic only, with Effect layer stand-ins. No UI, request or regression tests.
- **Contracts.** Serve changed RPCs and MCP tools on scratch data with `node apps/<app>/dist/server.js` after `vp run build`.
- **Web.** Rows and controls: desktop (1512×982) and mobile (466×678, Safari width 382). Shell and layout: also 3440×1440 and 669×951.
- **Web speed & MCP views.** Compare web vitals with `node tools/proof/vitals.js --keep <dir>` before building, then `node tools/proof/vitals.js --before <dir> [--viewport 382x678]`. Capture built MCP views across light/dark and narrow/wide hosts with `node tools/proof/mcp-views.js <out-dir> [app ...] [--clip <app>/<tool>]`.
- **Native.** Use the Duo Simulator for iPhone views and native features. Fold mid-gesture, reverse and resume; check jumps, keyboard focus, light/dark and reduced motion/transparency, and record all three poses for fold-sensitive changes (folded, open landscape, open portrait).
- **Stacks.** Treat a stack as one delivery unless the user specifies otherwise. Keep lower layers coherent with targeted checks, run full validation, builds and integrated review on the stack tip, and revalidate the combined result whenever a layer changes.
- **Agent changes.** Refresh [agent links](agents/skills/worker/references/maintenance.md#agent-links) when adding or removing a skill.
