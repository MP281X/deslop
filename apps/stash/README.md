# Stash

Set `STASH_PROXY`, the upstream media proxy, in `~/.deslop/stash.env`, since its URL carries credentials: the DataImpulse residential plan "stash", with `__sessid.{session}` after the login.

The app and share extension use the same HTTPS Stash server, App Group and sign-in Keychain group; prove shares on the separate scratch build below.

Stash ships FFmpeg and ffprobe from the same build (`n9.0.2-42-gd7643a0fe3-20261101`) and yt-dlp `2026.10.26` in `bin/` from `src/media/`. Stage FFmpeg and ffprobe together with the matching licenses, update the version here and publish a new Stash package version. Unpack the staged tools and check their versions, then run FFmpeg and ffprobe on a short locally recorded audio file before publishing; do not use a production source for the smoke check.

## Scratch proof

1. For migration proof, take a `.backup` with `sqlite3 -readonly` from production into a scratch checkout's data directory. Start the built server without `--domain`. Run the browser and share checks against a separate scratch server with synthetic data.
2. On the Mac, prepare and sign a separate simulator app and Share extension with a non-production bundle ID, matching App Group and the scratch HTTPS origin. Confirm that origin and the signed entitlements before launching the scratch app or selecting its share action. Never retarget the installed Stash or its share sheet.
3. Prove capture on the signed scratch app with a test Gateway. The card shows the item from its first frame, confirms Saved with Undo once the share is queued and closes after two seconds; Undo leaves nothing in Stash. The save is proved when it appears in Stash, and a share still on its first upload shows quietly as Sending, is sent again from the app if that upload is lost after five minutes, and a share Stash cannot take yet shows in red above the range until it is sent again by itself.

A derivative for organizing does not replace the saved photo.
