# OPM

The One Punch Man manga and webcomic reader.

`EXPO_PUBLIC_OPM_DEVELOPMENT=1` selects the Simulator build `xyz.mp281x.opm.dev`, the `opm-dev` chapter link scheme and sandbox APNs. Otherwise the app uses `xyz.mp281x.opm`, `opm` and production APNs. On the Simulator the app registers its bundle ID with `.dev` added, so the server sends through Apple's sandbox under the bundle ID itself.
