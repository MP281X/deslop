# Auth

For hosted GitHub sign-in, pass `--domain` and set the GitHub OAuth application's public `GITHUB_CLIENT_ID` and the comma-separated numeric `GITHUB_ADMINS` in Auth's settings. Register `https://auth.<domain>/auth/github/callback` as the GitHub callback. Put only `GITHUB_CLIENT_SECRET` in `~/.deslop/auth.env`.
