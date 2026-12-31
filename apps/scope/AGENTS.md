# Scope intent

- One screen: each app as quarter-hour squares (on web a box with a band per day, on iPhone a tile with its last 24 hours). No lists, search, run pages or time ranges; tools answer deeper queries in words (only `check_apps` draws a card) and explain any tile from the same read.
- Broken: a route repeatedly failing by its alert rule, until something says that may be over, for a week at most. Odd: it may be, as a newer release runs or the step passed again, or an app is above its baseline, routes weighted by run count. Fine again: a newer release ran the failing step cleanly three times as often as it took to fail once. A route that failed keeps every run until then, also where quiet successes are dropped.
- Failures name the failing span; diagnostics add context without repeating it.
