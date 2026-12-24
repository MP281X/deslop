# Gateway

Gateway is the identity service and the AI gateway for one person. It names every caller for the other apps, by tailnet device or browser session, signs its owner in with GitHub, holds their AI keys and shows it all as one screen of tiles: what each app spends on AI, each key, and each browser signed in.

Two things open the apps, and nothing else does:

- **Tailscale.** An untagged device of the same Tailscale account as this machine, and this machine itself, also while Tailscale is down. A tagged device, one shared in or another account's is asked to sign in.
- **GitHub.** The one account in `GITHUB_ADMINS`. Any other account sees "This account has no access".

For hosted GitHub sign-in, pass `--domain` and set the GitHub OAuth application's public `GITHUB_CLIENT_ID` and that one numeric account id, `GITHUB_ADMINS`, as flags or in `~/.deslop/gateway.env`; Gateway does not start with a domain until both and `GITHUB_CLIENT_SECRET` are set. Register `https://gateway.<domain>/auth/github/callback` as the GitHub callback. Keep `GITHUB_CLIENT_SECRET` only in that file.

If `GITHUB_ADMINS` is ever wrong, the tailnet still lets you in: put the right id in `~/.deslop/gateway.env` and run `systemctl --user restart deslop-gateway`. A missing or malformed id stops a new release from starting, and the updater puts the last serving one back.

Without `--domain` every caller is the developer, so a local Gateway needs no GitHub app.

Gateway's MCP server says which AI keys are saved and whether they work, and what AI cost by app and model, never a key, a device or a sign-in. Agents reach other MCP servers through T3, not Gateway.
