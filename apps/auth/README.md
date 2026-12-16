# Auth

Auth is the identity service. Open Gateway for sessions, approvals and provider keys. Auth still serves its private People MCP App and keeps the existing identity database.

For hosted GitHub sign-in, pass `--domain` and set the GitHub OAuth application's public `GITHUB_CLIENT_ID` and the comma-separated numeric `GITHUB_ADMINS` in Auth's settings. Register `https://auth.<domain>/auth/github/callback` as the GitHub callback. Put only `GITHUB_CLIENT_SECRET` in `~/.deslop/auth.env`.
