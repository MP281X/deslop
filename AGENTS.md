# Deslop

Personal apps with one user, who also develops them.

- **No compatibility.** Any route, RPC, key or stored shape may break: delete aliases and redirects.
- **Data.** Tables change only through a new numbered migration in their service, run on a copy of production with row counts compared. Data outside SQL is disposable.
- **Access.** Only Auth identifies callers, by tailnet device or GitHub sign-in. Apps have no sign-in of their own.
- **Dependencies.** New ones are the user's pick. Stay on `latest` except the pins in manifests. No patches or forks.
- **Proof.** Prove web views in the browser at these sizes: 3440×1440, 1920×1080, 1512×982 and the iPhone Duo folded (466×678), open (669×951), both rotated, and half-open; its Safari is 382 px wide folded. Prove iPhone views and native features (share extensions, push, Live Activities, the Dynamic Island, widgets) in the Duo Simulator, never the browser. A blocked proof, such as a missing tool or a failing signed build, is a fault to fix, not a "Not proven" line.
- **Not wanted.** An AI wrapper package; a stdio bridge, container or OpenTelemetry Collector (apps send telemetry straight to Scope); MCP tools for apps agents don't need (Trips, OPM, Portfolio).
- **Pull requests.** Once its walk and the main thread's pass are done and Verify passes on its head, rebased on the latest `main`, mark the PR ready.
- **Design.** The apps are mostly view-only: data arrives by share or paste, never typed. Lead with data over time, with the same one-tap ranges (10m, 1h, 24h, 7d, 30d) in every app. Mock in the dark theme; ship both.
  - **iPhone:** Apple's standard layout: a navigation title, the range as a labelled segmented control (10m · 1h · 24h · 7d · 30d) under it, the profile as the round account button at the top right as in the App Store, and grouped sections as in Settings or Health; ring gauges are the home's top section, with labelled numbers. Each screen is one SwiftUI tree: SwiftUI lists, sheets, forms and Swift Charts with white SF Symbols, one centred spinner per pane, failures as Apple's empty-state view with Retry, pictures at their own proportions, search at the bottom, and a keyboard that always dismisses.
  - **Web:** square cells split by 1 px rules, 32 px rows, mono labels; one header holds every control, the avatar last; no imitation of the Duo rail.
  - **Portfolio** looks as it does on the web, without a rail.
- **Tests.** Only our own logic, with Effect layer stand-ins. No UI, request or regression tests.
- **Measured claims.** A claim that something is faster, smaller or cheaper (time, memory, startup, bundle, tokens, CI minutes) carries numbers from real runs before and after the change, in its PR.

## Commands

- Checks: `vp run fix`, `vp run check` and `vp run test`; prove changes to the generator by creating and building an app and a package.
- A contract change is done only when its built server starts on scratch data and serves the changed RPCs or MCP tools.
- New apps and packages: `vp create app -- --name <name>` or `vp create package -- --name <name>`. Never copy one.
- Every app has a web app and an iPhone app, and Effect RPC over SQL. Each screen's model, messages and queries are written once in `screen.ts`; it has one web view in `web.ts` and one iPhone view in `iphone.ts`, each over its host drawings in `@deslop/components/web` or `@deslop/components/native` (Effect’s published UI and UI kit modules, and @effect/ui-native without React) and styled with the components package's style objects. A control, layout or behaviour that suits one platform goes in that platform's view only, never as an option the other ignores.
- An app follows Deploy's layout: `src/server.ts` and `app.ts` (`reads.ts` and `contracts.ts` only where a cycle needs them), `src/web` and `src/iphone` holding only `main.ts` and their icon assets, and one flat folder per feature with `contract`, `server`, `handlers`, `migrations`, `screen`, `web` and `iphone` (`shared` for code both client and server import, beside `contract`) plus a few named files, each beside its one test. No `lib/` or layer folders, no non-test app source over 400 lines. The runtime's app shell supplies sign-in, failed reads, the clock, the iPhone origin, session and router, and list-detail navigation; `tools/build` generates web, TypeScript and Expo setup from the app manifest and source. Keep app roots to `package.json`, `src`, `AGENTS.md` and `README.md`; put environment instructions in the app’s `AGENTS.md`, release binaries and notices in their owning feature, and native modules and targets under `src/modules` and `src/targets`. Lint enforces the layout and the cap for every app except those named in `UNMIGRATED` in `vite.config.ts`: remove an app's name there when it moves to this layout, and never add one.
- Web apps install from Safari for the PC; on the iPhone Duo, use the iPhone apps. They build with Expo's local tools, never EAS, and update from their own server through `expo-updates`; only a native change goes through TestFlight. Use Swift in the components package only for SwiftUI modifiers and views missing from @expo/ui; elsewhere use Swift only for share extensions and WidgetKit, as `@bacons/apple-targets` targets, plus the smallest Expo module JavaScript needs to reach them and one metadata-only clipboard function each in Stash and Trips; push goes through `expo-notifications`.
- After adding or removing a skill, rerun the agent links in the maintenance reference.

## Agent instructions

Write only what an agent would otherwise get wrong. Give agents the fewest steps and moving parts that do the job: each extra one can fail or break what he relies on, as a worktree per delegate kept a PR's changes out of his file tree. Replay a prompt or skill change on a real past message before merging.
