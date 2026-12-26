# @deslop/runtime

Shared server, client and iPhone runtime. Apps install with `npm install --global @deslop/<app>` and run as `<app> service install --domain <domain>` (`<app> --help` for options).

- **Secrets** go in `~/.deslop/<app>.env` (local previews: untracked `.env`), never in flags.
- Provide `AiGateway.layer` in the routes of apps that call `AiGateway`, so other servers do not bundle the model client.
- MCP view `_meta` pictures stay in chat history: draw nothing private.

## iPhone builds

On the Mac, in the app: `vp exec deslop-iphone prepare`, `pod install` in `ios/`, then build its Release scheme in Xcode.

## APNs

Apple caps payloads at 4 KB; callers own retry backoff and channel deletion (`createChannel` before `startActivity`, retry `deleteChannel` only on `Retry` or transport failure). Release profiles need Push Notifications (and Time Sensitive Notifications where used).
