---
name: verify
description: 'Load before building or checking anything the user can see in a web page or iPhone app, but not for a prototype: a new screen, a layout, colour, spacing, loading or fold bug, a one-line fix. How to run it, try it as the user would and show Before and After.'
---

# Verify

## Run it

- **Web:** the project's `preview` script, in Deslop with `APP=<app>`. `preview stop` ends it. To open it on the phone: `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`, then `https://<host>.tailnet-8c4c.ts.net:<port>`, and `tailscale serve --https=<port> off` when done.
- **iPhone:** a Duo Simulator on `macbook-pro` that no other thread is using, through T3's device tools. Builds are in Deslop's `.github/releasing.md`.

## Try it

1. Do the whole task like the user, from opening the app to coming back later. Use the worst data: hundreds of rows, long names, missing images, nothing at all, an error. On iPhone, also fold it halfway through.
2. Fix what jumps, loses input, needs a second try or looks worse than what the brief says was liked.
3. Blind walk: a fresh agent repeats step 1, told only the goal, what was liked and where it runs. Fix where it got stuck and have it walk those steps again.

## Show it

- One Before and After per change, with the same data, size and crop: a clip if it moves, a picture if it doesn't.
- In a PR, fill in the project's template in short, technical words, leaving out a line with nothing to say, and put them in its one `| Before | After |` table. It is all the user reads. Attach with `gh pr edit N --attach FILE` or `glab mr update N --attach FILE`, nothing private in them.
