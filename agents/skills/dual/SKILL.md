---
name: dual
description: "Load for anything at the user's job, Dual: Jira tickets, VPN, AWS, previews and data of the dual repository."
---

# Dual

GitLab `dual/dual` on `git.datapizza.tech`, as `matteopaludgnach`.

## Sign in

Give the user the link once and end the turn. Go on when they are back.

- **AWS**, when the session expired: `aws sso login --sso-session datapizza --use-device-code --no-browser`
- **VPN**, only when `curl -fsS --max-time 5 https://git.datapizza.tech/users/sign_in` fails:

  ```bash
  openvpn3 session-manage --config datapizza --disconnect
  openvpn3 session-start --config datapizza --background
  timeout 55 bash -c 'until openvpn3 session-auth | rg -o "https://\S+"; do sleep 1; done'
  ```

## Jira

Project `DOS`, board 1053, through DualOS.

- DualOS signs in as a service account, so `currentUser()` is not the user: use `712020:87e4f57e-6b5d-40ab-8dfa-faf159ead71a`.
- To Do is `status = "To Do"`. `statusCategory` also returns the Backlog.
- For "all tickets", read every page, unassigned ones too.
- **What to work on next:** rank the unassigned To Do by priority (P1 first), size and how well you can solve it alone. Change nothing.
- **Taking a ticket:** assign it to the user and move it to Doing (transition 21).
- **Before building one,** check whether the code already does it.

## Preview

The `preview` script runs the worktree's own build and database. `settle` deletes both. To read its data:

```bash
stage="wt-$(printf %s "$(git rev-parse --show-toplevel)" | sha256sum | cut -c 1-12)"
pg=$(docker ps -q --filter "label=alchemy::stage=$stage" --filter label=alchemy::id=Postgres)
docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "$pg" psql -U dual -d dual -c '\dt'
```
