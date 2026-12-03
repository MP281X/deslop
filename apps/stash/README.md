# Stash

Set `STASH_PROXY`, the upstream media proxy, in `~/.deslop/stash.env`, since its URL carries credentials: the DataImpulse residential plan "stash", with `__sessid.{session}` after the login.

For Live Activities, give Stash's server `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID`. Open the iPhone app once so the share extension has a push-to-start token.

On a Mac, run `vp run iphone:prepare`, then `pod install` in the generated `ios/` folder. Build the Release scheme in Xcode. The app and share extension use the same HTTPS Stash server, App Group, and Auth Keychain group. `EXPO_PUBLIC_APP_URL` defaults to `https://stash.mp281x.xyz`; use the separate scratch build below to prove shares.

Stash ships FFmpeg and ffprobe from the same build (`n9.0.2-42-gd7643a0fe3-20261101`) and yt-dlp `2026.10.26` in `bin/` from `src/media/`. Stage FFmpeg and ffprobe together with the matching licenses, update the version here and publish a new Stash package version. Unpack the staged tools and check their versions, then run FFmpeg and ffprobe on a short locally recorded audio file before publishing; do not use a production source for the smoke check.

## Scratch proof

1. For migration proof, take a `.backup` with `sqlite3 -readonly` from production into a scratch checkout's data directory. Record every table's row count and the migration numbers, start the built server with `DESLOP_DOMAIN` and `OTEL_URL` unset, then compare. Run the browser and share checks against a separate scratch server with synthetic data.
2. On the Mac, prepare and sign a separate simulator app and Share extension with a non-production bundle ID, matching App Group and the scratch HTTPS origin. Confirm that origin and the signed entitlements before launching the scratch app or selecting its share action. Never retarget the installed Stash or its share sheet.
3. Prove capture on the signed scratch app with test Auth. “Saved” is the server receipt; “Sending…” is an existing background transfer, not a save receipt.

The clipboard photo adapter accepts up to 20,000,000 bytes of JPEG. The file upload endpoint streams up to 1 GiB; that is separate from the RPC socket's 1 MiB incoming frame limit. Organizing receives at most 5,000,000 bytes per image and 6 MiB of image bytes total before base64 encoding. A derivative for organizing does not replace the saved photo.
