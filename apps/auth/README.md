# Auth

For hosted GitHub sign-in, set `DESLOP_DOMAIN`, the GitHub OAuth application's public `GITHUB_CLIENT_ID` and the comma-separated numeric `GITHUB_ADMINS` in Auth's settings. Register `https://auth.<domain>/auth/github/callback` as the GitHub callback. Put only `GITHUB_CLIENT_SECRET` in `~/.deslop/auth.env`.

On a Mac, set `EXPO_PUBLIC_APP_URL` to Auth’s HTTPS origin (defaults to `https://auth.mp281x.xyz`). For a signed iPhone build, run `vp run iphone:prepare`, install the generated iOS project's pods and build its Release scheme. For an over-the-air update, run `vp run build:iphone` with that matching native project and origin; a native change needs a new signed build.
