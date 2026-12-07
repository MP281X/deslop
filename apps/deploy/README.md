# Deploy

Run the Deploy server on the Linux x64 machine it shows. Inventory and metrics read systemd, the journal, `ss`, `/proc`, cgroup v2 and `df`, plus Docker and Tailscale where available. An unavailable inventory source reports its error and keeps its last known rows until it can be read again; those rows do not authorize controls. Process labels come from executable names, not command lines.

Reach uses Tailscale Serve for tailnet access, at this machine's Tailscale name and the port, and the [bundled Caddy](src/proxies/caddy.md) for public access; it does not add authentication to the backend. Only a Deslop app with Auth can be public, at its own name on the Auth domain. A Deslop app must answer with a domain and is saved under its own name. An ambiguous or unreadable port cannot be published. Restart, in a service's detail, and Logs require a currently owned user app service. Logs show the recent journal for the selected service and follow it only while open.

After `vp install` at the workspace root, `vp run build` in the app puts the server, web client and iPhone update in `dist/`. The T3 project's `preview` script with `APP=deploy` serves the web client and server on a scratch port; Deploy's `create_exposure` gives that port a tailnet address.

Deploy can change host controls only when using the installed data directory (`~/.deslop/deploy`) and a port outside the scratch range (20000–29999). Previews and the built server's `probe` command keep inventory reads but refuse Restart and creating or removing exposures. They do not reconcile saved exposures into the host's proxies.

To enable iPhone service alerts, configure `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID` on the installed Deploy server. After allowing notifications in the iPhone app, a service that stays failed for five minutes sends one alert for that stop. Tapping the alert opens the service without changing it. Scratch servers never send alerts.

On a Mac, set `EXPO_PUBLIC_APP_URL` in the app's `.env` to the server's HTTPS origin (defaults to `https://deploy.mp281x.xyz`), run `vp run iphone:prepare` and install the generated project's CocoaPods dependencies. Build its Release scheme in Xcode. Use the same generated project and origin for `vp run build:iphone` so updates match the installed app's native fingerprint.

The iPhone uses Auth's tailnet identity or GitHub sign-in. GitHub sign-in requires Deploy's registration in Auth and a signed build with matching Associated Domains. Set `EXPO_PUBLIC_AUTH_URL` to select a different Auth origin.
