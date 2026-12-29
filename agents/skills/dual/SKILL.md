---
name: dual
description: "Load for anything at the user's job, Dual: Jira tickets, VPN, AWS, previews and data of the dual repository."
---

# Dual

GitLab `dual/dual` on `git.datapizza.tech`, as `matteopaludgnach`.

## Sign in

Give the user the link once and end the turn; continue when back.

- **AWS** (expired): `aws sso login --sso-session datapizza --use-device-code --no-browser`
- **VPN** (only when `curl -fsS --max-time 5 https://git.datapizza.tech/users/sign_in` fails):

  ```bash
  openvpn3 session-manage --config datapizza --disconnect
  openvpn3 session-start --config datapizza --background
  timeout 55 bash -c 'until openvpn3 session-auth | rg -o "https://\S+"; do sleep 1; done'
  ```

## Pipelines & AWS

- **Never retry pipelines with canceled jobs** (can fire unintended AWS preview deploys). Push a new commit, or retry only a single failed (never canceled) confirmed non-deploy test/lint job.
- **Unexpected cloud start:** cancel any unintended AWS preview/deploy immediately; implementation threads alert the orchestrator once (delegated subagents return the alert to parent, never `t3_thread_send`), and orchestrator warns active sibling Dual threads immediately.

## Jira

Project `DOS`, board 1053, via DualOS.

- DualOS uses a service account (`currentUser()` is wrong): filter by `712020:87e4f57e-6b5d-40ab-8dfa-faf159ead71a`.
- To Do is `status = "To Do"` (`statusCategory` includes Backlog). Read every page.
- **Not yours:** never move, assign or touch tickets assigned to or worked on by others.
- **Propose:** user's own and unassigned To Do/Backlog tickets. Few big open → big item to plan; many → small ones needing little planning. P1 first.
- **Before proposing:** reproduce on current code; check code, open MRs and prod for existing fixes; call out obsolete/replaced tickets.
- **On `handoff`:** assign to user, move to Doing (transition 21), link to thread. Small tickets share one MR, one commit each.
- **Afterward:** follow MR regardless of repo rules: ready → PR Review, merged → To deploy, in prod → Done. Orchestrator checks prod before pages and moves reached tickets. No comments.

## Production data

`~/dumps/prod-db` starts this worktree's prod copy in seconds and prints its address; settling deletes it. Keys/sign-ins stripped, workflows/agents point nowhere (skills still do), nothing runs automatically; past runs are real.

Use unasked for every migration, query, list or screen: no row lost, no slow query, nothing breaking on real names/sizes. Never show customer names in a PR or page.

## Preview

`preview` runs this worktree's build on its prod copy as superadmin; `settle` deletes both. Read data:

```bash
stage="wt-$(printf %s "$(git rev-parse --show-toplevel)" | sha256sum | cut -c 1-12)"
pg=$(docker ps -q --filter "label=alchemy::stage=$stage" --filter label=alchemy::id=Postgres)
docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "$pg" psql -U dual -d dual -c '\dt'
```
