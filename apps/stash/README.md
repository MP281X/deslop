# Stash

Saves and organizes links, photos and audio into searchable notes and tag rule pages. Install: `npm install --global @deslop/stash && stash service install --domain <domain>`.

- `STASH_PROXY` in `~/.deslop/stash.env`: DataImpulse residential plan "stash", with `__sessid.{session}` after the login.
- Ships FFmpeg/ffprobe (`n9.0.2-42-gd7643a0fe3-20261101`) and yt-dlp (`2026.10.26`) from `src/media/` ([Native tools](../../agents/skills/deslop/references/releasing.md#native-tools)); smoke-test unpacked FFmpeg/ffprobe on a local audio file before publishing.
