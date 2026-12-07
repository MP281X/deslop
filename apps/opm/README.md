# OPM

The One Punch Man and webcomic reader.

`vp run preview` in the app builds and serves the web client and server. On a Mac, run `vp run iphone:prepare`, install the generated Xcode project's CocoaPods dependencies, and build its Release scheme. `vp run build:iphone` exports an update from the same generated project to match the installed app's fingerprint.

Set `EXPO_PUBLIC_APP_URL` to OPM's HTTPS origin and `EXPO_PUBLIC_AUTH_URL` to Auth's HTTPS origin in `.env` if they differ from `https://opm.mp281x.xyz` and `https://auth.mp281x.xyz`. Keep those origins and the variant the same when preparing the app and exporting its update, so the export matches the installed build's fingerprint.

GitHub sign-in uses Auth's app name `opm`. The signed app needs the `webcredentials:` entitlement for the Auth host, and that host's `/.well-known/apple-app-site-association` must list the signed team and bundle. Auth already serves both OPM bundle IDs. Auth must recognize the tailnet device or authorize the GitHub account.

`EXPO_PUBLIC_OPM_DEVELOPMENT=1` selects the Simulator build `xyz.mp281x.opm.dev`, the `opm-dev` chapter link scheme and the sandbox APNs topic `xyz.mp281x.opm.dev.push-type.liveactivity`. Otherwise the app uses `xyz.mp281x.opm`, `opm` and the production topic `xyz.mp281x.opm.push-type.liveactivity`. On the Simulator the app registers its bundle ID with `.dev` added, so the server sends through Apple's sandbox under the bundle ID itself. Chapter announcements are ActivityKit push-to-start notifications; there is no separate alert subscription.
