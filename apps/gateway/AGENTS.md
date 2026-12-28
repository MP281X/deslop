# Gateway intent

- **AI.** Two calls, one key each: Claude's messages with the Anthropic key, Gemini's `generateContent` with the OpenCode key. Nothing else leaves with a key. Show keys masked. Count only OpenCode calls with a reported payer. Prefix estimated or incomplete spend with `~`.
- **One glance:** who/what uses AI, how much, and whether sign-ins and keys are healthy. Tailnet callers need no session.
- **Three kinds.** Gateway alone says who calls, and every call of every app names who may make it. A guest is any browser, known by a cookie Gateway makes, without a sign-in; what an app sees of one cannot be traced or carried to another app. A user signed in with GitHub and was approved once by the admin; whoever still waits is a guest. The admin is one GitHub account and untagged devices of this machine's Tailscale account. No more roles, no permissions to edit, no invitations, no list of people in an app.
- **People.** The admin approves, refuses or removes with one tap on the wall. A user sees only their own browsers, keys and use, never other people or the admin's keys. Gateway's MCP tools are the admin's alone. Of a person keep only GitHub number, name and dates; of a guest nothing, not even in a log.
- **Who pays.** A call an app makes for a user takes that user's key and never another; without one it is refused. Work for nobody in particular is the admin's.
- **Fail closed.** Any session, device or response not naming somebody is a guest, and whatever names no access is the admin's alone. Unreachable Tailscale is an outage for remote devices, never a re-sign-in prompt; admit localhost without it so local apps keep AI calls. This machine's address alone names nobody, as an app here can be made to fetch ours: an app shows the key Gateway keeps for this account, and an agent, terminal or browser of the admin's is known by who opened its connection.
- **Actions.** Never retry or repeat a mutation that may have taken effect.
- **Paste.** Paste a key on its tile to save immediately, no second confirmation.
- **Excluded.** Device codes, app grants, OAuth servers, client registrations, launchers.
