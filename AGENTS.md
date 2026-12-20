# Deslop

One developer, one user. Break routes, RPCs, keys and stored shapes rather than keeping aliases or redirects.

- **Conventions.** Apply patterns to all apps and generators and enforce them in static analysis. Show the old form fails, its replacement passes and a second fix changes nothing. Decode external data into usable domain values. Preserve inference and prefer Effect modules over local wrappers.
- **Data.** Change service tables only through a new numbered migration in that service. Use library migrations for library tables. Run on a production copy and compare row counts. Narrowing a stored schema, including JSON, also requires a migration and decoding every affected row on that copy. Non-SQL data is disposable.
- **Access.** Only Gateway identifies callers, by tailnet device or GitHub sign-in.
- **Dependencies.** Ask before adding one. Use `latest` except existing pins. No patches, forks, AI wrapper packages, stdio bridges, containers or OpenTelemetry Collectors. Every app has an interactive MCP App. Keep private documents, credentials and visitor details out of model context.
- **Apps.** Share one Effect model between web and iPhone. The iPhone uses native Liquid Glass controls; the web composes its design system's primitives and never restyles them, and a new need extends a primitive in [web](packages/components/src/web) and its [shared model](packages/components/src/shared), never app-local markup (no product surface is blue; `deslop-lint styles` enforces tokens and scale): the [gallery](packages/components/src/gallery/index.html) (`vp run --filter @deslop/components gallery`) draws each in light and dark, as in the reference screens [wide](packages/components/src/gallery/wide.png) and [folded](packages/components/src/gallery/folded.png). Design for one hand folded and extra context open. Preserve selection, scroll, focus and pending work across folds. Distribute native updates through TestFlight only, never EAS.
- **Generators.** Use `vp create app -- --name <name>` or `vp create package -- --name <name>` instead of copying. After generator changes create and build both.

## Proof

- **Tests.** Our own logic only, with Effect layer stand-ins. No UI, request or regression tests.
- **Contracts.** Serve changed RPCs and MCP tools on scratch data with `node apps/<app>/dist/server.js` after `vp run build`.
- **Web.** Rows and controls: 1512×982 and Duo folded (466×678, Safari width 382). Shell and layout: also 3440×1440 and Duo open (669×951).
- **Web speed & MCP views.** Compare web vitals with `node tools/proof/vitals.js --keep <dir>` before building, then `node tools/proof/vitals.js --before <dir> [--viewport 382x678]`. Capture built MCP views across light/dark and narrow/wide hosts with `node tools/proof/mcp-views.js <out-dir> [app ...] [--clip <app>/<tool>]`.
- **Native.** Use the Duo Simulator for iPhone views and native features. Fold mid-gesture, reverse and resume. Check jumps, keyboard focus, contrast, light/dark and reduced motion/transparency. Record both poses for fold-sensitive changes.
- **Stacks.** Default to one PR. When a large feature warrants a stack (at most three layers in one implementation worktree), treat it as one delivery unless the user specifies otherwise. Run full validation, builds and integrated review on the stack tip. Keep lower layers coherent and run targeted checks. Revalidate the combined result whenever a layer changes.
- **Agent changes.** Fix stale references. Refresh [agent links](agents/skills/worker/references/maintenance.md#agent-links) when adding or removing a skill.
