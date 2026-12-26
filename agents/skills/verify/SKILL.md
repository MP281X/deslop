---
name: verify
description: 'Load first in every implementation thread, and before building or checking anything the user can see in a web page or iPhone app, one-line fixes included. Not for prototypes.'
---

# Verify

**Merge-ready:** the brief is met, and the last commit is green, without conflicts and used as in 5, with migrations run on a production copy. A milestone is not an end, a check that couldn't run is not a pass.

1. **Before:** reproduce it and capture it. If you can't, with other data, sizes and builds too, stop and say so. Read the history that led to it.
2. **Build.** An advisor settles small doubts. Return questions together, once nothing else is left to do.
3. **Review:** a fresh advisor of another family than yours, if any has more than 0% left, even when `quota` names yours, for bugs and regressions, each shown by a run. You judge them. Only access, data loss and migrations get a second round.
4. **Blind walk,** for screens: a fresh agent does 5, told only the goal, what was liked and where it runs.
5. **Use it** on the last commit, as the user: from opening the app to coming back later, at the common sizes, with data that fills it: hundreds of rows, long names, missing images, nothing, an error; on iPhone, folding halfway. No real name or document in a picture or a PR. Fix what jumps, loses input, needs a second try or looks worse than what was liked. A later commit, for a red check too, starts this again.
6. **After:** same data, size and crop, a clip if it moves. Fill in the PR template in short technical words and attach with `gh pr edit N --attach FILE` or `glab mr update N --attach FILE`, nothing private. Leave the checkout clean and nothing running.

## Where it runs

How to run it and where its data comes from: the project's skill, `deslop` or `dual`.

- **Web:** the project's `preview` script; `preview stop` ends it. On the phone: `tailscale serve --bg --https=<port> http://127.0.0.1:<port>`, off when done.
- **iPhone:** a free Duo Simulator on `macbook-pro`. Simulators that our agents left running may be shut down without asking.
