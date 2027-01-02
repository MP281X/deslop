# Gateway

Says who calls every app: a guest, a user, the app's admin, or the owner, who is the admin of them all. Each pays AI calls with their own keys.

For GitHub sign-in, register `https://gateway.<domain>/auth/github/callback`, set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (file only) and `GITHUB_ADMINS` (the owner's numeric GitHub user id) in `~/.deslop/gateway.env`, then install (`gateway` will not start with `--domain` without all three):

```bash
npm install --global @deslop/gateway && gateway service install --domain <domain>
```

Others sign in with GitHub and wait until the owner approves them on Gateway's wall. Tap an app on their row to change what they are there: nothing, a user or its admin. The eye at the row's end makes this device that person in every app, for an hour or until you press it again.

OPM, Trips and Stash give each person who may use them a copy of the app's data in `~/.deslop/<app>/people/<GitHub id>`; it stays when the person is removed.

If `GITHUB_ADMINS` is wrong, tailnet still lets you in: fix `~/.deslop/gateway.env` and run `systemctl --user restart deslop-gateway`.
