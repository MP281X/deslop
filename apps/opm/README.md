# OPM

The One Punch Man and webcomic reader.

GitHub sign-in uses Gateway's app name `opm`. The signed app needs the `webcredentials:` entitlement for the Gateway host, and that host's `/.well-known/apple-app-site-association` must list the signed team and bundle. Gateway already serves both OPM bundle IDs.

`EXPO_PUBLIC_OPM_DEVELOPMENT=1` selects the Simulator build `xyz.mp281x.opm.dev`, the `opm-dev` chapter link scheme and sandbox APNs. Otherwise the app uses `xyz.mp281x.opm`, `opm` and production APNs. On the Simulator the app registers its bundle ID with `.dev` added, so the server sends through Apple's sandbox under the bundle ID itself.
