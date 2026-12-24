# Gateway intent

- **AI.** Two calls, one key for each: Claude's messages with the Anthropic key, Gemini's `generateContent` with the OpenCode key. Nothing else leaves with a key. Show keys only masked. Count only OpenCode calls with a reported payer. Mark estimated or incomplete spend with `~`.
- **One glance:** who and what uses the AI, how much, and whether sign-ins and keys are fine. Tailnet callers need no session.
- **One person.** Gateway lets in one GitHub account and the untagged devices of this machine's own Tailscale account; everybody else is told "This account has no access" or asked to sign in. The wall lists the owner's own browsers; nothing lists anyone else, asks for access or decides on it, and no app reads a role.
- **Fail closed.** A session, device or answer that does not name the owner is nobody, whatever an older Gateway let in. Tailscale that does not answer is an outage for every other device, never a reason to sign in again; this machine is let in without it, so its apps keep their AI calls.
- **Actions.** Never retry or repeat a mutation when it may already have taken effect.
- **Paste.** A key is pasted on its own tile and saved at once, without a second confirmation.
- **Excluded.** Device codes, app grants, OAuth servers, client registrations and launchers.

Local settings go in this app’s untracked `.env`:

```dotenv
GITHUB_CLIENT_SECRET=
```
