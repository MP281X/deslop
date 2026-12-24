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
- To Do is `status = "To Do"`. `statusCategory` also returns the Backlog. Read every page.
- **Not yours:** never move, assign or work on a ticket that is assigned to someone else or that they work on.
- **What to propose:** the user's own and the unassigned ones in To Do and Backlog. With few big things open, a big one to plan; with many, small ones that need little or no planning. P1 first.
- **Before proposing one,** reproduce it on the current code and look for a fix already made, in the code, the open MRs and production. Say whether it still makes sense: old ones may be useless or replaced.
- **On `proceed`:** assign it to the user, move it to Doing (transition 21) and link it to its thread. Small tickets share one MR, one commit each.
- **After that** it follows its MR, whatever the repository's own rule says: marked ready is PR Review, merged is To deploy, in production is Done. The orchestrator checks production before it sends a page and moves those that got there. No comments, no new tickets.

## Production data

`~/dumps/prod-db` starts this worktree's own copy of production in seconds and prints its address; `preview` runs on one too. Settling the thread deletes both. Keys and sign-ins are taken out, workflows and agents point to no real address (skills still do), and nothing runs by itself. What past runs recorded is real.

Use it without being told, for every migration, query, list or screen: no row lost, no slow query, nothing that breaks on real names and sizes. Never show customer names in a PR or a page.

## Preview

The `preview` script runs the worktree's own build on its own copy of production, signed in as a superadmin. `settle` deletes both. To read its data:

```bash
stage="wt-$(printf %s "$(git rev-parse --show-toplevel)" | sha256sum | cut -c 1-12)"
pg=$(docker ps -q --filter "label=alchemy::stage=$stage" --filter label=alchemy::id=Postgres)
docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "$pg" psql -U dual -d dual -c '\dt'
```
