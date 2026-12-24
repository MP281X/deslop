---
name: dual
description: "Load for anything at the user's job, Dual: Jira tickets, work mail, calendar, VPN, AWS logs, the dual repository."
---

# Dual

Repo: GitLab `dual/dual` on `git.datapizza.tech`.

## Accounts

Write as GitHub `MP281X` and GitLab `matteopaludgnach`. Preview tokens are read-only. Post in Discord only to his test channel, only when asked.

## AWS

Expired default profile: run `aws sso login --sso-session datapizza --use-device-code --no-browser`, give the autofill URL once, end turn.

## Jira and Google

Project `DOS`, board 1053, `https://datapizza.atlassian.net/browse/<key>`; user account ID `712020:87e4f57e-6b5d-40ab-8dfa-faf159ead71a`.

- **Tools.** DualOS uses a service account: use the account ID instead of `currentUser()`/`@me` for "mine". For "all issues", paginate every status and assignee including unassigned. `To Do` is `status = "To Do"` (`statusCategory` includes Backlog).
- **Triage (read-only).** Rank unassigned To Do Epics, Tasks, Stories and Bugs by priority (P1 highest), size and code fit, then propose. When asked to take a ticket, only assign it to the user and transition to Doing (21).
- **Ticket key** in a request, branch or commit: verify requirements against shipped code.
- **Google.** Read only work calendar and mail, `matteopaludgnach@datapizza.tech` (`google-api.*`, calendar `primary`), in `Europe/Rome` (no `Intl` in sandbox: convert by offset).

## VPN

Only for GitLab access or reconnect requests, probe from `worker`: `curl -fsS --max-time 5 https://git.datapizza.tech/users/sign_in >/dev/null`. Keep working sessions. If unreachable, run below, give the printed URL once, end turn, and re-probe after confirmation.

```bash
openvpn3 session-manage --config datapizza --disconnect
openvpn3 session-start --config datapizza --background
# The authentication request can arrive after session-start returns.
timeout 55 bash -c 'until openvpn3 session-auth | rg -o "https://\S+"; do sleep 1; done'
```

## Preview

T3 `preview` serves local production builds on `127.0.0.1` without watchers or Tailscale rewrites; `stop` stops the systemd unit; `settle` stops it and runs `bun run preview:destroy`. Expose remotely on demand per [Screens](../screens/SKILL.md#run-it), never by rewriting Dual or with `sudo`. If Dual changes a rewritten preview line, propose updating via `t3_project_update`.

Each worktree's Postgres container has Alchemy labels `alchemy::stack=dualos-local`, `alchemy::stage=wt-<first 12 hex of SHA-256 of worktree realpath>`, `alchemy::id=Postgres`; db/role `dual` (`infra/saas/local.run.ts`, `scripts/preview.sh`). Query read-only via container `psql`:

```bash
root=$(cd "$(git rev-parse --show-toplevel)" && pwd -P)
stage="wt-$(printf '%s' "$root" | shasum -a 256 | cut -c 1-12)"
pg=$(docker ps -q --filter label=alchemy::stack=dualos-local --filter "label=alchemy::stage=$stage" --filter label=alchemy::id=Postgres)
docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "$pg" psql -U dual -d dual -X -c '\dt'
```

## Tracing

Send dev API/worker traces to Scope (keep production PostHog config):

```bash
OTEL_RESOURCE_ATTRIBUTES="scope.runtime=server,scope.run.started_unix_nano=$(date +%s%N)" \
POSTHOG_PROJECT_TOKEN=scope-dev POSTHOG_OTLP_BASE_URL=https://scope.mp281x.xyz
```
