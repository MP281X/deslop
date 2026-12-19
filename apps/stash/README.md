# Stash

Saves and organizes links, photos and audio into searchable notes and tag rule pages.

Set `STASH_PROXY`, the upstream media proxy, in `~/.deslop/stash.env`, since its URL carries credentials: the DataImpulse residential plan "stash", with `__sessid.{session}` after the login.

Stash ships FFmpeg and ffprobe from the same build (`n9.0.2-42-gd7643a0fe3-20261101`) and yt-dlp `2026.10.26` in `bin/` from `src/media/` (see [Native tools](../../.github/releasing.md#native-tools)). Stage FFmpeg and ffprobe together with matching licenses, update the version here and publish a new Stash package version. Before publishing, unpack the staged tools, check their versions and smoke-test FFmpeg and ffprobe on a short local audio file (never a production source).
