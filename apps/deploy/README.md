# Deploy

Run the Deploy server on the Linux x64 machine it shows. Inventory and metrics read systemd, the journal, `ss`, `/proc`, cgroup v2 and `df`, plus Docker where available.

Exposures use the [bundled Caddy](src/proxies/caddy.md) for public access, which adds no authentication to the backend. Caddy itself checks every five seconds that the app of that name answers on its port, and holds a visitor's request for up to ten seconds while it restarts. Every 30 seconds Deploy brings Caddy in line with its table of public apps and closes one whose port is not held by the main process of its own service.

Only an installed server (`~/.deslop/deploy`, port outside 20000–29999) manages exposures or reconciles proxies; previews are read-only and send no alerts.

iPhone alerts for crash loops and disk or RAM pressure go to every registered phone (see [APNs](../../packages/runtime/README.md#apns)).

The screen is a wall that `src/health` works out, rows beside the open one on the web and tiles on the iPhone: the machine, one for each app and one that holds the helpers (databases, proxy, jobs). The web draws them over the last hour, day, week or month, as `?range=` says. A tile turns red once an app has been down for a minute; its cause is a known error in the app's last journal lines, never the lines themselves, else what systemd says.
