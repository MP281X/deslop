# Deslop app runtime

Every app installs with `npm install --global @deslop/<app>` and runs as `<app> service install --domain mp281x.xyz`; `<app> --help` lists the rest.

- **Secrets** go in `~/.deslop/<app>.env`, never in flags.
- **Node** comes from Vite+: the updater runs the npm beside it.
- **macOS.** Keep a GUI user logged in, even when installing over SSH: launch agents start only at login.

## Server

- An app whose services call `AiGateway` provides `AiGateway.layer` in its own routes, so other servers do not bundle the model client.
- Run commands with `server/process.executeProcess`.
- An app whose RPC payloads exceed 1 MiB passes `runApp` a larger `maxFrameSize`.
- An app serves only through `layerHttp`, `layerRpc` and `layerMcp`, so every surface names who may call it or the app does not compile: a route is `route.public`, `route.member` or `route.admin`; an RPC group carries `RpcPublic` or `RpcMember`, with `RpcAdmin` on an RPC inside `RpcMember`; every MCP tool is a member's. `rg "route\.public|RpcPublic"` lists everything anonymous.
- Only what a service unit starts is the installed app. Any other start is a test server: it listens on 20000–29999 (25102 for Deploy unless told otherwise) and refuses the installed apps' ports, their data in `~/.deslop` and a database copied with Deploy's live addresses in it.
- Without a domain, an app that starts while Tailscale is offline answers only on its own machine, and restarts itself under its tailnet name once Tailscale is back.
- Admin-only work takes the `Admin` that `server/auth.requireAdmin` returns; admin RPC and HTTP handlers read `CurrentAdmin`, and MCP handlers call `requireAdmin` before the service.

## iPhone builds

On the Mac, in the app: `vp exec deslop-iphone prepare`, `pod install` in the generated `ios/`, then build its Release scheme in Xcode; the build embeds the JavaScript, so every change reaches a phone only as a new signed build. `vp exec deslop-iphone` bundles that JavaScript and writes `.expo/iphone-fingerprint`, which Release compares with its TestFlight receipts.

## APNs

- Provide `layerApnsClient` to `Apns.layer` at the server entry; app services keep their own HTTP client, notification policy and per-device delivery records.
- Handle every `ApnsAnswer`. `ChannelGone`: nothing is owed for that channel. `TooLarge` (over Apple's 4 KB, never sent): never forget a token for it. Delete a channel again only after `deleteChannel` answers `Retry` or fails without an answer.
- A Live Activity start is three calls, so the app writes the channel down before the phone hears of it: `startHeld` (a start just told to retry or too large), `createChannel`, `startActivity(target, leg, channel, body)`. The app deletes channels; the runtime never does.

Apps using `layerNotifications` model each `Notice` as one incident under its own replace-in-place id, with a level (passive, active or time-sensitive), an exact screen to open and buttons only where they save opening the app. A changed title or level replaces the alert; an incident that ends is withdrawn or replaced by its recovery; the open app shows no banner. Each installed server needs `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, a domain and Gateway's recipient check. Release profiles need Push Notifications for each bundle, and Time Sensitive Notifications where a notice is time-sensitive. The server verifies current access in one batch before sending, and again before acting on a button. Checkout and preview servers leave delivery off.

## Client

A screen keeps only its own messages; the shell owns the clock, the sign-in, Retry and the refusals. Subscribe to reads with `observeRead`, and read time through `client/clock`'s `clockAtom(every)`.
