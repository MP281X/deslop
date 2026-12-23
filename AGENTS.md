# Deslop

One developer, one user. Break routes, RPCs, keys and stored shapes rather than keeping aliases or redirects.

- **Conventions.** Apply a pattern to all apps and generators, and enforce it in static analysis ([lint rules](tools/lint/AGENTS.md)). Decode external data into usable domain values, preserve inference and prefer Effect modules over local wrappers.
- **Data.** Change service tables only through a new numbered migration in that service, and library tables through the library's own. Narrowing a stored schema, JSON included, needs one too. Run it on a production copy (`sqlite3 -readonly` `.backup`), compare row counts and decode every affected row. Non-SQL data is disposable.
- **Access.** Only Gateway identifies callers, by tailnet device or GitHub sign-in. Keep private documents, credentials and visitor details out of model context.
- **Dependencies.** Ask before adding one. `vp run check` holds the rest: newest versions, and no patches, forks, AI wrappers, stdio bridges, containers (OpenTelemetry Collectors included) or EAS.
- **Apps.** Web and iPhone share one Effect model. An app is a server and any mix of parts. A part (web page, iPhone app, MCP tools with their view) exists when its files do and then follows every rule of that part; never name an app as an exception. Use native Liquid Glass controls on iPhone; on web extend [web](packages/components/src/web) and [shared](packages/components/src/shared) `@deslop/components` instead of app-local markup or styles, without blue. Preview with `vp run --filter @deslop/components gallery`; reference screens [wide](packages/components/src/gallery/wide.png) and [folded](packages/components/src/gallery/folded.png). Design for one hand folded and extra context open, preserving selection, scroll, focus and pending work across folds.
- **iPhone uploads.** TestFlight only, once a day for the apps that changed; a merge uploads nothing. When I ask for one sooner, run `gh workflow run deploy.yaml`.
- **Generators.** Use `vp create app -- --name <name>` (with `--part web|iphone|mcp`, repeated, for fewer than all) or `vp create package -- --name <name>` instead of copying.

## Proof

- **Tests.** Our own logic only, with Effect layer stand-ins. No UI, request or regression tests.
- **Contracts.** Serve changed RPCs and MCP tools on scratch data with `node apps/<app>/dist/server.js` after `vp run build`.
- **Web.** Rows and controls: desktop (1512×982) and mobile (466×678, Safari width 382). Shell and layout: also 3440×1440 and 669×951.
- **Web speed & MCP views.** On a built base run `node tools/proof/vitals.js --keep <dir>`, then after building the change `node tools/proof/vitals.js --before <dir> [--viewport 382x678]`. Capture built MCP views across light/dark and narrow/wide hosts with `node tools/proof/mcp-views.js <out-dir> [app ...] [--clip <app>/<tool>]`.
- **Native.** Use the Duo Simulator for iPhone views and native features, in light/dark and reduced motion/transparency. For fold-sensitive changes, fold mid-gesture, reverse and resume, check jumps and keyboard focus, and record all three poses (folded, open landscape, open portrait).
- **Stacks.** Treat a stack as one delivery unless I say otherwise: targeted checks on lower layers, full validation, builds and review on the tip, again whenever a layer changes.
- **Agent changes.** After merging an added or removed skill, refresh [agent links](agents/skills/worker/references/maintenance.md#agent-links).
