# Stash intent

- **Queue.** The share extension and a drop on the web page save to the same list; the iPhone app never offers the clipboard.
- **Reading.** Read and tag each saved link once; a failed note is asked again by itself, three times with growing waits, and a migration's re-read asks again. Re-reads resume where they stopped and overwrite a note only after the new read succeeds.
- **AI.** Organise notes with the person's Anthropic key, not their catalogue balance. Transcribe audio with Zen when usable captions are missing. Keep usable speech even if part of the transcription fails. Treat audio as silent only when transcription confirms there is no speech.
- **Production.** The iPhone app and share sheet always use `https://stash.mp281x.xyz`, which `deslop-stash.service` serves on dev from production data in `~/.deslop/stash`; a preview (the T3 project's `preview` script with `APP=stash`) serves a scratch copy they never reach.

Local settings go in this app’s untracked `.env`:

```dotenv
STASH_PROXY=
```
