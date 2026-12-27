# @deslop/runtime

Shared server, client and iPhone runtime. Apps install with `npm install --global @deslop/<app>` and run as `<app> service install --domain <domain>` (`<app> --help` for options).

- **Secrets** go in `~/.deslop/<app>.env` (local previews: untracked `.env`), never in flags.
- Provide `AiGateway.layer` in the routes of apps that call `AiGateway`, so other servers do not bundle the model client.
- MCP view `_meta` pictures stay in chat history: draw nothing private.

## iPhone builds

Actions builds a Debug Simulator client per Expo native fingerprint. For a branch with native changes, dispatch `simulator.yaml` on that branch with `apps=<app>`. TestFlight uses the release fingerprint instead.

On the worker, start the scratch server, then run `.github/simulator.sh <app> [scratch-port]` from the checkout. Install the printed app on the Mac Simulator once per native key. Leave the script running: it forwards Metro and the server over Tailscale for Fast Refresh. Stop it to close both forwards. No checkout or development tools beyond Xcode are needed on the Mac.

## APNs

Apple caps payloads at 4 KB; callers own retry backoff and channel deletion (`createChannel` before `startActivity`, retry `deleteChannel` only on `Retry` or transport failure). Release profiles need Push Notifications with broadcast capability, Time Sensitive Notifications and an App Group.
