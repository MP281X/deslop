# Deslop

One developer, one user: break routes, RPCs, keys and stored shapes rather than keeping aliases.

- **Conventions.** Apply a pattern to all apps and generators and enforce it in the [linter](tools/lint/AGENTS.md). `vp run check` names each fault and its fix. Prefer Effect modules over local wrappers.
- **Less code.** None for impossible cases. Handle errors and loading once per independent part of a screen, unless splitting makes the screen better. A rare case is handled in the shared part or left out.
- **Data.** Change service tables only through a new numbered migration in that service, library tables through the library's own. Narrowing a stored schema, JSON included, needs one too. Run it on a production copy (`sqlite3 -readonly` `.backup`), compare row counts and decode every affected row. Non-SQL data is disposable.
- **Spans.** A span is one wait, named `Module.action`; its attributes say on what (app, port, host, command), how many, and whether it was kept or fetched, never anything private.
- **Access.** Only Gateway identifies callers, by tailnet device or GitHub sign-in. Keep private documents, credentials and visitor details out of model context.
- **Dependencies.** Ask before adding one.
- **Apps.** An app is a server and any mix of web page, iPhone app and MCP tools; web and iPhone share one Effect model. Start from `vp create app -- --name <name>` (`--part web|iphone|mcp`, repeatable) or `vp create package -- --name <name>`, never a copy. Extend `@deslop/components` instead of app-local markup, except a public page with a design of its own, which draws itself in `view.ts` and `view.css`. See the parts with `vp run --filter @deslop/components gallery`. Design folded and one-handed first, and keep selection, scroll, focus and pending work across folds.
- **iPhone uploads.** TestFlight only, once a day by themselves. When I ask for one sooner, run `gh workflow run deploy.yaml`.
- **Agent rules.** When a change to `agents/` or an `AGENTS.md` would drop a rule, show me that rule and let me decide.

## My taste

- **Native.** The iPhone app looks like Apple's own, the web like Linear or T3 Code, MCP views minimal, and all apps like one family. Real system controls, never imitations.
- **Dense, not crowded.** Use the full width and the space the Duo gives for more content, not bigger parts. No empty bands.
- **Seen, not read.** A meaningful icon, colour or position before a word; official logos. No explaining text, no fact shown twice, no value nobody acts on.
- **Few taps.** Frequent actions stay in sight. Avoid popups, drawers and extra pages.
- **Dark first.** I only use the dark theme, so show that one.
- **Over time.** A trend beats the value of this instant.
- **Still.** Nothing shifts between states, a skeleton has the shape of what it stands for, and icons and rows line up. Empty, loading and error screens get the same care. Motion only answers an action.
- **Quiet.** Content and each app's own colour bring the colour. No gradients, nested cards, blue tokens, emoji or decoration.

## Proof

- **Tests.** Our own logic only, with Effect layer stand-ins. No UI, request or regression tests, but a rule that reads the request itself (keys, addresses, limits) is asked with one built in memory.
- **Contracts.** Serve changed RPCs and tools on scratch data with `node apps/<app>/dist/server.js` after `vp run build`; `tools/proof/servers.js` starts one and calls its tools.
- **Web.** 1512×982 and 466×678 (Safari width 382); shell and layout also 3440×1440 and 669×951. Speed: `node tools/proof/vitals.js --keep <dir>` on the base build, `--before <dir>` on the change (`--viewport 382x678` for the phone).
- **MCP views.** `node tools/proof/mcp-views.js <out-dir> [app ...] [--clip <app>/<tool>]`.
- **iPhone.** Duo Simulator, light and dark, reduced motion and transparency. For fold-sensitive changes, fold mid-gesture, reverse and resume, and record folded, open landscape and open portrait.
