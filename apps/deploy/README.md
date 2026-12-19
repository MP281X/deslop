# Deploy

Run the Deploy server on the Linux x64 machine it shows. Inventory and metrics read systemd, the journal, `ss`, `/proc`, cgroup v2 and `df`, plus Docker and Tailscale where available.

Exposures use Tailscale Serve for tailnet access (at this machine's Tailscale name and port) and the [bundled Caddy](src/proxies/caddy.md) for public access; neither adds authentication to the backend.

Only an installed server (`~/.deslop/deploy`, port outside 20000–29999) manages exposures or reconciles proxies; previews are read-only and send no alerts.

iPhone alerts for crash loops and disk or RAM pressure go to every registered phone (see [APNs](../../packages/runtime/README.md#apns)).
