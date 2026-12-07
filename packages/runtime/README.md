# Deslop app runtime

Every app installs with `npm install --global @deslop/<app>` and runs as `<app> service install --domain mp281x.xyz`; `<app> --help` lists the rest.

- **Secrets** go in `~/.deslop/<app>.env`, never in flags.
- **Node** comes from Vite+: the updater runs the npm beside it.
- **Priority.** On Linux the apps share `deslop.slice`: ten times an agent's CPU share under contention, and their first gigabyte spared from reclaim once the machine's slices above it carry the same protection.
- **macOS.** Keep a GUI user logged in, even when installing over SSH: launch agents start only at login.

## Server

- An app whose services call `AiGateway` provides `AiGateway.layer` in its own routes, so other servers do not bundle the model client.
- Run commands with `server/process.executeProcess`.
- An app whose RPC payloads exceed 1 MiB passes `runApp` a larger `maxFrameSize`.

## iPhone updates

- In an app, `vp run build:iphone` exports the update. `vp run iphone:prepare` generates the iOS project with the same config and native sources so the archive and server use the same runtime version. The phone downloads updates at launch and uses the download on the next launch; there is no Expo account or service.
- Ship `dist/iphone` in the same package as `dist/server.js`. The server offers that update only to clients on its fingerprint, through Auth like any other native request.

## Authorization

An app serves only through `layerHttp`, `layerRpc` and `layerMcp`; the router is out of its reach, so every surface names who may call it or the app does not compile. A route is `route.public`, `route.member` or `route.admin`; an RPC group carries `RpcPublic` or `RpcMember`, with `RpcAdmin` on an RPC inside `RpcMember`; every MCP tool is a member's. `CurrentUser` and `CurrentAdmin` come only from those gates, so a public handler that reads the caller does not compile. `rg "route\.public|RpcPublic"` lists everything anonymous.

`server/auth.requireAdmin(user, message)` returns a branded `shared/auth.Admin`. Admin-only service methods take that value; admin RPC and HTTP handlers read `CurrentAdmin`, and MCP handlers call `requireAdmin` before the service.

## APNs

- Provide `layerApnsClient` to `Apns.layer` at the server entry; app services keep their own HTTP client, notification policy and per-device delivery records.
- Handle every `ApnsAnswer`. `ChannelGone`: nothing is owed for that channel. `TooLarge` (over Apple's 4 KB, never sent): never forget a token for it. Delete a channel again only after `deleteChannel` answers `Retry` or fails without an answer.
- A Live Activity start is three calls, so the app writes the channel down before the phone hears of it: `startHeld` (a start just told to retry or too large), `createChannel`, `startActivity(target, leg, channel, body)`. The app deletes channels; the runtime never does.

## Client clocks

Read time through `client/clock`'s `clockAtom(every)`, and pass that value to `shared/format`'s `ageOf` and `dayOf`.

## App shell

An app's screen keeps only its own messages; `client/shell` owns the clock, the sign-in, Retry and the refusals.

- Define the shell once with `appShell({every, name})` and draw the screen inside its `view`, passing its parts (`now`, `authenticate`, `retry`, `signingIn`, `problem(reads)`) on to the view. `readState(reads)` says whether reads `failed` or are `stale`; `components/shell`'s `problemScreen` draws a refusal or a sign-in.
- Subscribe to reads with `observeRead`: the shell retries the reads on screen and, on the web, signs in when the server asks for it.
- Mount on a host's layer: `web/shell`'s `layerWebShell(name)` or `iphone/shell`'s `layerIPhoneShell({name, route, replace?})`, which takes the origins, the `<name>://` scheme, the Keychain session and the router from the app's name. The Expo config reads the same origins from `shared/origins`' `iphoneOrigins(name)`.
