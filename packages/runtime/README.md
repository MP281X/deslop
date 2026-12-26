# Deslop app runtime

Every app installs with `npm install --global @deslop/<app>` and runs as `<app> service install --domain mp281x.xyz`; `<app> --help` lists the rest.

- **Secrets** go in `~/.deslop/<app>.env`, never in flags. An app's `preview` script reads the same names from the untracked `.env` in its own folder.
- **Node** comes from Vite+. Each release keeps a hard link to the one it runs on, so `vp env clean` stops nothing. An update takes the newest here, on trial like a release: what does not serve gives way to the release `~/.deslop/<app>/proven` leads to, which also runs the updater, and is not tried again. The flags are those of the first line of the release's `dist/server.js`.

## Server

- An app whose services call `AiGateway` provides `AiGateway.layer` in its own routes, so other servers do not bundle the model client.
- An agent tool lives in its feature's `mcp.ts`. `viewed(tool, {title})` gives it a picture, drawn by the `<tool>_view` handler; the runtime serves the page and sends the picture in each result's `_meta`, which the calling model never reads but the chat keeps: draw nothing private.
- An app whose RPC payloads exceed 1 MiB passes `runApp` a larger `maxFrameSize`.
- An app serves only through `layerHttp`, `layerRpc` and `layerMcp`, so every surface names who may call it or the app does not compile: a route is `route.public` or `route.member`; an RPC group carries `RpcPublic` or `RpcMember`; every MCP tool is a member's. The one member is the owner Gateway names. `rg "route\.public|RpcPublic"` lists everything anonymous.
- Only what a service unit starts is the installed app. Any other start is a test server: it listens on 20000–29999 (25102 for Deploy unless told otherwise), keeps its data in the checkout's `.deslop/<app>`, lets every caller in when it has no `--domain`, and refuses the installed apps' ports and their data in `~/.deslop`. A copied database is safe to open: a test server controls nothing outside itself.
- Without a domain, an app that starts while Tailscale is offline answers only on its own machine, and restarts itself under its tailnet name once Tailscale is back.

## iPhone builds

On the Mac, in the app: `vp exec deslop-iphone prepare`, `pod install` in the generated `ios/`, then build its Release scheme in Xcode, which embeds the JavaScript.

A phone runs the newest JavaScript its own native part can run. `vp exec deslop-iphone` writes it to `dist/iphone` under the native key: Expo’s fingerprint of the native modules, the Swift, the Expo config and `.github/iphone`. The app's server offers it at `/api/iphone-update` to phones with that key, and a merge uploads a build to TestFlight when the key changes or the build nears expiry. The app fetches it on every return, as a patch of the version it runs where that was one of the last eight this server sent (`iphone-patch.ts`, packed by the host's `bzip2`), and starts it two seconds after it leaves the screen, at the same address, unless something is open over it: a ticket, a question, a sign-in. Scroll and what a screen keeps in its model start over. A version that fails before its first frame gives way to the one before it. Simulator copies never update.

## APNs

- Provide `layerApnsClient` to `Apns.layer` at the server entry; app services keep their own HTTP client and what to alert about.
- Handle every `ApnsAnswer`, and wait before sending again after a `Retry`: nothing here remembers it. `ChannelGone`: nothing is owed for that channel. `TooLarge` (over Apple's 4 KB, never sent): never forget a token for it. Delete a channel again only after `deleteChannel` answers `Retry` or fails without an answer.
- A Live Activity start is two calls, so the app writes the channel down before the phone hears of it: `createChannel`, `startActivity(target, channel, body)`. The app deletes channels; the runtime never does.

Apps using `layerNotifications` model each `Notice` as one incident under its own replace-in-place id, with a level (passive, active or time-sensitive) and an exact screen to open. A changed title or level replaces the alert; an incident that ends is withdrawn or replaced by its recovery; a `lasting` notice is news, told once and never to a phone that registers later; the open app shows no banner. Each installed server needs `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, a domain and Gateway's word on which sessions still stand. Release profiles need Push Notifications for each bundle, and Time Sensitive Notifications where a notice is time-sensitive. Checkout and preview servers leave delivery off.
