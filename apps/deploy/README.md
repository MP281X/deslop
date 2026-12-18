# Deploy

Run the Deploy server on the Linux x64 machine it shows. Inventory and metrics read systemd, the journal, `ss`, `/proc`, cgroup v2 and `df`, plus Docker and Tailscale where available.

Expose uses Tailscale Serve for tailnet access, at this machine's Tailscale name and the port, and the [bundled Caddy](src/proxies/caddy.md) for public access; it does not add authentication to the backend.

Deploy can change host controls only when using the installed data directory (`~/.deslop/deploy`) and a port outside the scratch range (20000–29999). Previews keep inventory reads but refuse Restart and creating or removing exposures, and never reconcile saved exposures into the host's proxies or send alerts.

iPhone alerts for crash loops and disk or RAM pressure need `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID` on the installed server and go to every signed-in phone. iPhone GitHub sign-in needs `config.iphone.signIn` and a signed build with matching Associated Domains.
