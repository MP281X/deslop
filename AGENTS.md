# Deslop

One developer, one user: break routes, RPCs, keys and stored shapes; no aliases.

- **Conventions.** Apply patterns to all apps and the generator; enforce in the [linter](tools/lint/AGENTS.md). `vp run check` names each fault and fix. Prefer Effect modules over local wrappers.
- **One way.** Each problem has one correct solution, the same in every app: web and iPhone, sign-in, live reads, config. A new app chooses nothing. Never a cheaper second way to save lines.
- **Live.** Every screen follows its server through a stream. No polling, no refresh button.
- **Less code.** Skip impossible cases. Handle errors and loading once per independent screen part unless splitting improves it. Handle rare cases in shared code or omit them.
- **Data.** Change service tables via a new numbered migration in that service, library tables in that library; narrowing stored schemas (JSON included) needs one too. Non-SQL data is disposable.
- **Spans.** One wait per span; attributes state target (app, port, host, command), count, and kept vs fetched; nothing private.
- **Access.** Only Gateway identifies callers. Keep private documents, credentials and visitor details out of model context.
- **Dependencies.** Ask before adding one.
- **Apps.** Web and iPhone share one Effect model. Scaffold with `vp create app`, never by copying. Design folded, one-handed first; keep selection, scroll, focus and pending work across folds.
- **iPhone uploads.** Native changes go through TestFlight as they merge; TypeScript reaches phones from each app's server. App and server may be out of step: write nothing for older versions of either.
- **Merging.** Once its checks pass, the orchestrator merges fixes, cleanup and improvements itself, without my `merge`. Changes to design, behaviour, stored data or these rules wait for me.
- **Usage limits.** T3 Code snoozes a thread that stops because its usage limit ran out and restarts it at the reset. Leave it alone until then.
- **Agent rules.** Show me any rule a change to `agents/` or `AGENTS.md` would drop and let me decide.

## My taste

- **Native.** iPhone matches Apple, web matches Linear or T3 Code, MCP views minimal, all one family. Real system controls only.
- **Dense, not crowded.** Use full width and Duo space for more content, not bigger parts. No empty bands.
- **Seen, not read.** Icon, colour or position before words; official logos. No explaining text, duplicate facts, or unactionable values.
- **Few taps.** Keep frequent actions visible. Avoid popups, drawers and extra pages.
- **Dark first.** I only use dark theme; show that one.
- **Over time.** Prefer trends over instant values.
- **Still.** No layout shifts between states; skeletons match content shape; icons and rows align. Give empty, loading and error states equal care. Motion only answers actions and stops under reduced motion.
- **Quiet.** Colour comes from content and app accent. No gradients, nested cards, emoji or decoration.

## Proof

- **Tests.** Our logic only. No UI, request or regression tests; test request-reading rules (keys, addresses, limits) with in-memory requests.
- Running, testing and releasing: the `deslop` skill.
