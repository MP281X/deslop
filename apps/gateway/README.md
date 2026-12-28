# Gateway

Says who calls every app: a guest, a user the admin approved, or the admin. Each pays AI calls with their own keys.

For GitHub sign-in, register `https://gateway.<domain>/auth/github/callback`, set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (file only) and `GITHUB_ADMINS` (the admin's numeric GitHub user id) in `~/.deslop/gateway.env`, then install (`gateway` will not start with `--domain` without all three):

```bash
npm install --global @deslop/gateway && gateway service install --domain <domain>
```

Others sign in with GitHub and wait until the admin approves them on Gateway's wall. OPM, Trips and Stash give each approved person a copy of the app's data in `~/.deslop/<app>/people/<GitHub id>`; it stays when the person is removed.

If `GITHUB_ADMINS` is wrong, tailnet still lets you in: fix `~/.deslop/gateway.env` and run `systemctl --user restart deslop-gateway`.
