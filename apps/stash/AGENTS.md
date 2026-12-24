# Stash intent

- One glance: recent saves as pictures and what is stuck. Agents answer the rest.
- Share on iPhone, drop a link on web; never offer clipboard.
- Retry failures individually. Resume interrupted work; replace a note only on success. Organizing derivatives never replace saved photos.
- Use the owner's Anthropic key, not catalogue credit. Keep partial speech; never treat failed transcription as silence.
- Installed app and share extension hit production. Prove shares on a [scratch build that can share](../../.github/releasing.md#simulator-builds), never by retargeting installed Stash: sheet closes immediately, alerting only on failure; save is proved when the item appears; first upload shows a Sending tile and retries from the app after 5 min if unanswered; queued items show Not sent until accepted; refused items show red with the reason until deleted.

Untracked `.env`:

```dotenv
STASH_PROXY=
```
