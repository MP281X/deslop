# Deslop app runtime

Every app installs with `npm install --global @deslop/<app>` and runs as `<app> service install --domain mp281x.xyz`; `<app> --help` lists the rest.

- **Secrets** go in `~/.deslop/<app>.env`, never in flags.
- **Node** comes from Vite+: the updater runs the npm beside it.

## Server

- An app whose services call `AiGateway` provides `AiGateway.layer` in its own routes, so other servers do not bundle the model client.
- Run commands with `server/process.executeProcess`.
- An agent tool lives in its feature's `mcp.ts`. `viewed(tool, {title})` gives it a picture, drawn by the `<tool>_view` handler; the runtime serves the page.
- An app whose RPC payloads exceed 1 MiB passes `runApp` a larger `maxFrameSize`.
- An app serves only through `layerHttp`, `layerRpc` and `layerMcp`, so every surface names who may call it or the app does not compile: a route is `route.public` or `route.member`; an RPC group carries `RpcPublic` or `RpcMember`; every MCP tool is a member's. The one member is the owner Gateway names. `rg "route\.public|RpcPublic"` lists everything anonymous.
- Only what a service unit starts is the installed app. Any other start is a test server: it listens on 20000–29999 (25102 for Deploy unless told otherwise), keeps its data in the checkout's `.deslop/<app>`, lets every caller in when it has no `--domain`, and refuses the installed apps' ports, their data in `~/.deslop` and a database copied with Deploy's live addresses in it.
- Without a domain, an app that starts while Tailscale is offline answers only on its own machine, and restarts itself under its tailnet name once Tailscale is back.

## iPhone builds

On the Mac, in the app: `vp exec deslop-iphone prepare`, `pod install` in the generated `ios/`, then build its Release scheme in Xcode; the build embeds the JavaScript, so every change reaches a phone only as a new signed build. `vp exec deslop-iphone` bundles that JavaScript and writes `.expo/iphone-fingerprint`, which Release compares with the last TestFlight upload.

## APNs

- Provide `layerApnsClient` to `Apns.layer` at the server entry; app services keep their own HTTP client and what to alert about.
- Handle every `ApnsAnswer`. `ChannelGone`: nothing is owed for that channel. `TooLarge` (over Apple's 4 KB, never sent): never forget a token for it. Delete a channel again only after `deleteChannel` answers `Retry` or fails without an answer.
- A Live Activity start is three calls, so the app writes the channel down before the phone hears of it: `startHeld` (a start just told to retry or too large), `createChannel`, `startActivity(target, leg, channel, body)`. The app deletes channels; the runtime never does.

Every app registers its phones, forgets them, checks who is still signed in and keeps what each was told in `NotificationDevices`. Trips registers its push-to-start token there too, through `registrationRoutes`, and only the Live Activities themselves are its own. Apps using `layerNotifications` model each `Notice` as one incident under its own replace-in-place id, with a level (passive, active or time-sensitive), an exact screen to open and buttons only where they save opening the app. A changed title or level replaces the alert; an incident that ends is withdrawn or replaced by its recovery; a `lasting` notice is news, told once and never to a phone that registers later; the open app shows no banner. Each installed server needs `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, a domain and Gateway's word on which sessions still stand. Release profiles need Push Notifications for each bundle, and Time Sensitive Notifications where a notice is time-sensitive. The server verifies current access in one batch before sending, and again before acting on a button. Checkout and preview servers leave delivery off.

## Client

A screen keeps only its own messages; the shell owns the clock, the sign-in, Retry and the refusals. Subscribe to reads with `observeRead`, and read time through `client/clock`'s `clockAtom(every)`.
