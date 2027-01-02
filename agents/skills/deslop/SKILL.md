---
name: deslop
description: 'Load to run, test, release or add an app of the Deslop repository.'
---

# Deslop

## Tests

Run from the repository root, e.g. `vp test apps/signal`, so Signal uses native Node and the project timeout.

## Run an app

After `vp run build`: `node apps/<app>/dist/server.js`. It answers on its port plus 20000 (Stash 25108; `--port` for another), keeps its data in the checkout's `.deslop/<app>` and never touches the installed apps. Every caller is the developer. To click through it: `preview` with `APP=<app>`.

## Data

- **Screens and pictures:** make it up. The first start creates the tables; stop it and insert rows into `.deslop/<app>/data.sqlite`.
- **Migrations and queries:** a copy of the real data, never on screen: `sqlite3 -readonly ~/.deslop/<app>/data.sqlite ".backup <copy>"`. Compare the row counts and decode every affected row.

## Look at it

- **Web:** 1512×982 and 466×678 (Safari width 382); shell and layout also 3440×1440 and 669×951.
- **Frames:** In Chrome DevTools → Performance, record while playing or scrolling, stop, then hover over frames in the Frames track to read their duration.
- **Chat card:** `tools/call` on `/mcp`; the picture is the HTML in `_meta["deslop/view"]`, inside the page `ui://deslop/<tool>`. At 390, 630 and 760 wide.
- **iPhone:** Duo Simulator, dark, reduced motion and transparency. Fold halfway, back and on again; record folded, open landscape and open portrait. Builds: references/releasing.md.

## Release

A new app, npm, TestFlight, native tools: references/releasing.md.
