# Stash intent

- One glance: what was saved lately, as pictures, and what is stuck. Agents answer the rest.
- Share on iPhone, drop on web. Never offer the clipboard.
- Re-read failures individually. Resume interrupted work and replace a note only on success. A derivative for organizing does not replace the saved photo.
- Use the person’s Anthropic key, not catalogue credit. Keep partial speech and never mistake failed transcription for silence.
- The installed app and share extension reach production, not a local preview. Prove shares only on a separate signed simulator build with a non-production bundle ID, matching App Group, scratch HTTPS origin and a test Gateway (confirm origin and entitlements first; never retarget installed Stash): the sheet closes at once and an alert appears only when a share fails; save is proved when the item appears in Stash; a first upload shows as a tile marked Sending and is sent again from the app after 5 min; one Stash can't take yet shows as Not sent until it is; one it refused is red with why until it is deleted.

Local settings go in this app’s untracked `.env`:

```dotenv
STASH_PROXY=
```
