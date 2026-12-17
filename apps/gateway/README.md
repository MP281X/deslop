# Gateway

Gateway is the identity service and the AI gateway. It signs people in with GitHub, keeps their browser sessions, lets admins approve new people and names every caller for the other apps, by tailnet device or session cookie. It also holds each person's masked AI keys.

For hosted GitHub sign-in, pass `--domain` and set the GitHub OAuth application's public `GITHUB_CLIENT_ID` and the comma-separated numeric `GITHUB_ADMINS` in Gateway's settings. Register `https://gateway.<domain>/auth/github/callback` as the GitHub callback. Put only `GITHUB_CLIENT_SECRET` in `~/.deslop/gateway.env`.

Without `--domain` every caller is the developer, so a local Gateway needs no GitHub app.

Gateway's MCP server lists your AI keys and removes one, and lets admins review people. Agents reach other MCP servers through T3, not Gateway.
