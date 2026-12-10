# Deslop

Personal apps with one user, who also develops them.

- **No compatibility.** Any route, RPC, key, or stored shape may break: delete aliases and redirects.
- **Data.** Service tables change only via a new numbered migration in that service, run on a copy of production with row counts compared (library tables come from the library's migrations). A schema that reads stored rows, JSON columns included, narrows only with a migration, proven by decoding every affected row on that copy. Data outside SQL is disposable.
- **Access.** Only Auth identifies callers, by tailnet device or GitHub sign-in. Apps have no sign-in of their own.
- **Dependencies.** New ones are the user's pick. Stay on `latest` except existing pins; no patches or forks.
- **Proof.** Prove web views at 3440×1440, 1920×1080, 1512×982, and iPhone Duo folded (466×678), open (669×951), rotated, and half-open (Safari folded is 382 px). Prove iPhone views and native features (share extensions, push, Live Activities, Dynamic Island, widgets) in the Duo Simulator, not the browser. A blocked proof is a fault to fix, not a "Not proven" line.
- **Not wanted.** AI wrapper packages; stdio bridges, containers, or OpenTelemetry Collectors (apps send telemetry straight to Scope); MCP tools for apps agents don't need (Trips, OPM, Portfolio).
- **Pull requests.** Mark ready once the walk, main-thread pass, and Verify pass on the head rebased onto latest `main`.
- **Input & tests.** Apps are mostly view-only (data arrives by share or paste). Test only our own logic with Effect layer stand-ins — no UI, request, or regression tests.
- **Measured claims.** Any performance, size, token, or cost claim carries before/after numbers from real runs in its PR.

## Commands and layout

- **Checks & generators:** `vp run fix`, `vp run check`, `vp run test`, then `vp run mutants` on a committed branch (fails on each mutation of a changed line that its package's tests run but don't catch; untested lines pass). New apps/packages use `vp create app -- --name <name>` or `vp create package -- --name <name>` (never copy); prove generator changes by creating and building an app and a package.
- **Contract changes:** after `vp run build`, prove by starting `node apps/<app>/dist/server.js` on scratch data and serving the changed RPCs or MCP tools (`vp run check` doesn't).
- **App layout:** every app has web + iPhone clients over Effect RPC and SQL. Model, messages, and queries live once in `screen.ts`, with one web view in `web.ts` and one iPhone view in `iphone.ts`. Follow Deploy's lint-enforced layout (`reads.ts`/`contracts.ts` only for cycles; `shared` beside `contract`). Keep app roots to `package.json`, `src`, `AGENTS.md`, and `README.md`; put local env instructions in the app's `AGENTS.md`, binaries/notices in their owning feature, and native modules/targets under `src/modules` and `src/targets`.
- **Distribution:** web apps install from Safari on PC; iPhone Duo uses the native iPhone apps built with Expo's local tools (no EAS) and updated only through TestFlight (push via `expo-notifications`).
- **Agent config:** write only what an agent would otherwise get wrong, with the fewest steps and moving parts. Replay prompt or skill changes on real past messages before merging, fix any doc line a change makes false, and rerun the agent links in `agents/skills/worker/references/maintenance.md` after adding or removing a skill.
