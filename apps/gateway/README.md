# Gateway

Identity and AI gateway for one person.

For GitHub sign-in, register `https://gateway.<domain>/auth/github/callback`, set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (file only) and `GITHUB_ADMINS` (one numeric GitHub user id) in `~/.deslop/gateway.env`, then install (`gateway` will not start with `--domain` without all three):

```bash
npm install --global @deslop/gateway && gateway service install --domain <domain>
```

If `GITHUB_ADMINS` is wrong, tailnet still lets you in: fix `~/.deslop/gateway.env` and run `systemctl --user restart deslop-gateway`.
