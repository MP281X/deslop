# Deploy

Run the Deploy server on the Linux x64 machine it shows. Inventory and metrics read systemd, the journal, `ss`, `/proc`, cgroup v2 and `df`, plus Docker and Tailscale where available. Unavailable inventory sources are reported separately. Reach uses Tailscale Serve for tailnet access and the bundled Caddy for public access; it does not add authentication to the backend.

After `vp install` at the workspace root, `vp run build` in the app puts the server, web client and iPhone update in `dist/`. Run `vp run preview deploy` at the root to serve the web client and server over the tailnet.

Deploy can change host controls only when using the installed data directory (`~/.deslop/deploy`) and a port outside the scratch range (20000–29999). Previews and the built server's `probe` command keep inventory reads but refuse Restart, Stop, Run now, and creating or removing exposures. They do not reconcile saved exposures into the host's proxies.

On a Mac, set `EXPO_PUBLIC_APP_URL` in the app's `.env` to the server's HTTPS origin (defaults to `https://deploy.mp281x.xyz`), run `vp run iphone:prepare` and install the generated project's CocoaPods dependencies. Build its Release scheme in Xcode. Use the same generated project and origin for `vp run build:iphone` so updates match the installed app's native fingerprint.

The iPhone uses Auth's tailnet identity or GitHub sign-in. GitHub sign-in requires Deploy's registration in Auth and a signed build with matching Associated Domains. Set `EXPO_PUBLIC_AUTH_URL` to select a different Auth origin.
