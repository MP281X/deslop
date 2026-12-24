# Gateway intent

- **AI.** Two calls, one key each: Claude's messages with the Anthropic key, Gemini's `generateContent` with the OpenCode key. Nothing else leaves with a key. Show keys masked. Count only OpenCode calls with a reported payer. Prefix estimated or incomplete spend with `~`.
- **One glance:** who/what uses AI, how much, and whether sign-ins and keys are healthy. Tailnet callers need no session.
- **One person.** Admit only one GitHub account and untagged devices of this machine's Tailscale account; tell others "This account has no access" or prompt sign-in. The wall lists only the owner's browsers; never list others, request/decide access, or expose roles to apps.
- **Fail closed.** Any session, device or response not naming the owner is nobody, regardless of older Gateway behaviour. Unreachable Tailscale is an outage for remote devices, never a re-sign-in prompt; admit localhost without it so local apps keep AI calls.
- **Actions.** Never retry or repeat a mutation that may have taken effect.
- **Paste.** Paste a key on its tile to save immediately, no second confirmation.
- **Excluded.** Device codes, app grants, OAuth servers, client registrations, launchers.

Untracked `.env`:

```dotenv
GITHUB_CLIENT_SECRET=
```
