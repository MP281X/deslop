# Scope intent

- One screen: each app as quarter-hour squares (on web a box with a band per day, on iPhone a tile with its last 24 hours). No lists, search, run pages or time ranges; tools answer deeper queries in words (only `check_apps` draws a card) and explain any tile from the same read.
- Broken: a route repeatedly failing by its alert rule, and after it went quiet until a newer release ran the failing step well or, where successes are dropped, newer ones ran a day without failing it, for a week at most. Odd: an app above its baseline, routes weighted by run count.
- Failures name the failing span; diagnostics add context without repeating it.
