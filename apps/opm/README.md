# OPM

The One Punch Man and webcomic reader.

GitHub sign-in uses Auth's app name `opm`. The signed app needs the `webcredentials:` entitlement for the Auth host, and that host's `/.well-known/apple-app-site-association` must list the signed team and bundle. Auth already serves both OPM bundle IDs.

`EXPO_PUBLIC_OPM_DEVELOPMENT=1` selects the Simulator build `xyz.mp281x.opm.dev`, the `opm-dev` chapter link scheme and the sandbox APNs topic `xyz.mp281x.opm.dev.push-type.liveactivity`. Otherwise the app uses `xyz.mp281x.opm`, `opm` and the production topic `xyz.mp281x.opm.push-type.liveactivity`. On the Simulator the app registers its bundle ID with `.dev` added, so the server sends through Apple's sandbox under the bundle ID itself.
