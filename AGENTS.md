# Deslop

One developer, one user: break routes, RPCs, keys and stored shapes; no aliases.

- **Conventions.** Apply patterns to all apps and the generator; enforce in the [linter](tools/lint/AGENTS.md). `vp run check` names each fault and fix. Prefer Effect modules over local wrappers.
- **Less code.** Skip impossible cases. Handle errors and loading once per independent screen part unless splitting improves it. Handle rare cases in shared code or omit them.
- **Data.** Change service tables via a new numbered migration in that service, library tables in that library; narrowing stored schemas (JSON included) needs one too. Test on a production copy (`sqlite3 -readonly` `.backup`): compare row counts and decode every affected row. Non-SQL data is disposable.
- **Spans.** One wait per span, named `Module.action`; attributes state target (app, port, host, command), count, and kept vs fetched; nothing private.
- **Access.** Only Gateway identifies callers (tailnet device or GitHub sign-in). Keep private documents, credentials and visitor details out of model context.
- **Dependencies.** Ask before adding one.
- **Apps.** Server plus any mix of web, iPhone and MCP; web and iPhone share one Effect model. Scaffold with `vp create app -- --name <name>` (`--part web|iphone|mcp`, repeatable), never by copying. Extend `@deslop/components` over app-local markup, except custom-designed public pages (`view.ts`, `view.css`). View parts: `vp run --filter @deslop/components gallery`. Design folded, one-handed first; keep selection, scroll, focus and pending work across folds.
- **iPhone uploads.** TypeScript changes reach phones from each app's server. Native changes go through TestFlight, automatic hourly. For an earlier one on request, run `gh workflow run deploy.yaml`.
- **Agent rules.** Show me any rule a change to `agents/` or `AGENTS.md` would drop and let me decide.

## My taste

- **Native.** iPhone matches Apple, web matches Linear or T3 Code, MCP views minimal, all one family. Real system controls only.
- **Dense, not crowded.** Use full width and Duo space for more content, not bigger parts. No empty bands.
- **Seen, not read.** Icon, colour or position before words; official logos. No explaining text, duplicate facts, or unactionable values.
- **Few taps.** Keep frequent actions visible. Avoid popups, drawers and extra pages.
- **Dark first.** I only use dark theme; show that one.
- **Over time.** Prefer trends over instant values.
- **Still.** No layout shifts between states; skeletons match content shape; icons and rows align. Give empty, loading and error states equal care. Motion only answers actions and stops under reduced motion.
- **Quiet.** Colour comes from content and app accent. No gradients, nested cards, blue tokens, emoji or decoration.

## Proof

- **Tests.** Our logic only, with Effect layer stand-ins. No UI, request or regression tests; test request-reading rules (keys, addresses, limits) with in-memory requests.
- **Contracts.** Serve changed RPCs/tools on scratch data via `node apps/<app>/dist/server.js` after `vp run build`; `tools/proof/servers.js` starts one and calls its tools.
- **Web.** 1512×982 and 466×678 (Safari width 382); shell/layout also 3440×1440 and 669×951. Speed: `node tools/proof/vitals.js --keep <dir>` on base, `--before <dir>` on change (`--viewport 382x678` for phone).
- **MCP views.** `node tools/proof/mcp-views.js <out-dir> [app ...]`.
- **iPhone.** Duo Simulator, light and dark, reduced motion and transparency. Speed: `node tools/proof/motion.js`, base and change in turns. Fold-sensitive changes: fold mid-gesture, reverse and resume; record folded, open landscape and open portrait.
