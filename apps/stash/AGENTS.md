# Stash intent

- Share on iPhone, drop on web. Never offer the clipboard.
- Re-read failures individually. Resume interrupted work and replace a note only on success. A derivative for organizing does not replace the saved photo.
- Use the person’s Anthropic key, not catalogue credit. Keep partial speech and never mistake failed transcription for silence.
- The installed app and share extension reach production, not a local preview. Prove shares only on a separate signed simulator build with a non-production bundle ID, matching App Group, scratch HTTPS origin and a test Gateway (confirm origin and entitlements first; never retarget installed Stash): card shows the item from frame 1, confirms Saved with Undo once queued and closes after 5 s (Undo leaves nothing in Stash); save is proved when the item appears in Stash; first-upload shares show quietly as Sending at the top of the list and retry from the app after 5 min; shares Stash can't take yet show there with why until auto-retried.

Local settings go in this app’s untracked `.env`:

```dotenv
STASH_PROXY=
```
