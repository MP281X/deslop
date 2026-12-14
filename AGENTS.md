# Deslop

One developer, one user. Break routes, RPCs, keys and stored shapes rather than keeping aliases or redirects.

- **Conventions.** A pattern is complete when the repository, generators and static analysis agree. Show the old form fails, its replacement passes and a second fix changes nothing. Decode external data into usable domain values. Preserve inference and prefer Effect modules over local wrappers.
- **Data.** Change service tables only through a new numbered migration in that service. Use library migrations for library tables. Run on a production copy and compare row counts. Narrowing a stored schema, including JSON, also requires a migration and decoding every affected row on that copy. Non-SQL data is disposable.
- **Access.** Only Auth identifies callers, by tailnet device or GitHub sign-in.
- **Dependencies.** Ask before adding one. Use `latest` except existing pins. No patches, forks, AI wrapper packages, stdio bridges, containers or OpenTelemetry Collectors. Every app has an interactive MCP App. Keep private documents, credentials and visitor details out of model context.
- **Apps.** Share one Effect model between web and iPhone. Use native Liquid Glass controls. Design for one hand folded and extra context open. Preserve selection, scroll, focus and pending work across folds. Distribute native updates through TestFlight only, never EAS.
- **Generators.** Use `vp create app -- --name <name>` or `vp create package -- --name <name>` instead of copying. After generator changes create and build both.

## Proof

Use the worktree’s [compact Duo renderer](agents/skills/visuals/references/duo.md) for visual proposals and proof. Show the result first and Before last. Prefer aligned stills and mark exact targets.

- **Tests.** Our own logic only, with Effect layer stand-ins. No UI, request or regression tests.
- **Contracts.** Serve changed RPCs and MCP tools on scratch data with `node apps/<app>/dist/server.js` after `vp run build`.
- **Web.** 3440×1440, 1512×982 and Duo folded (466×678, Safari width 382) and open (669×951).
- **Native.** Use the Duo Simulator for iPhone views and native features. Fold mid-gesture, reverse and resume. Check jumps, keyboard focus, VoiceOver, largest text, contrast, light/dark and reduced motion/transparency. Record both poses for fold-sensitive changes.
- **Stacks.** One stack is one delivery. Split PRs to make review easier. Assume the entire stack merges together unless the user specifies otherwise. Run full validation, builds and integrated review on the stack tip. Keep lower layers coherent and run targeted checks. Revalidate the combined result whenever a layer changes.
- **Agent changes.** Replay real requests. Fix stale references. Refresh [agent links](agents/skills/worker/references/maintenance.md#agent-links) when adding or removing a skill.
