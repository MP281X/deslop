# Gateway intent

- **AI.** Each person saves one key per provider: OpenCode for catalogue and Go, Anthropic for Claude, and OpenAI for its API. Show keys only masked. Count only OpenCode calls with a reported payer. Mark estimated or incomplete spend with `~`.
- **Sessions.** Show one browser session per row, most recently active first. Tailnet callers need no session.
- **People.** GitHub sign-ins wait for an admin unless the person is already allowed or is an admin. A tailnet sighting lets a person in from the tailnet but approves no browser; declining them keeps that. Only a member can be removed; a waiting person is denied. A tailnet user stays the GitHub account its first sighting resolved, never asked by login again, until the person is removed. An unfinished sign-in can expire without affecting existing sessions.
- **Actions.** Never retry or repeat a mutation when it may already have taken effect.
- **Paste.** The credential dialog submits the new secret without a second confirmation.
- **Excluded.** Device codes, app grants, OAuth servers, client registrations and launchers.

Local settings go in this app’s untracked `.env`:

```dotenv
GITHUB_CLIENT_SECRET=
```
