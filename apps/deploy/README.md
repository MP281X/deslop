# Deploy

Monitors a Linux x64 host and manages public Caddy exposures. Install: `npm install --global @deslop/deploy && deploy service install --domain <domain>`.

Exposures via [bundled Caddy](src/proxies/caddy.md) add no backend authentication. Alerts use [APNs](../../packages/runtime/README.md#apns).
