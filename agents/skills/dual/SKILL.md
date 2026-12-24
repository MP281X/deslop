---
name: dual
description: "Load for anything at the user's job, Dual: Jira tickets, work mail, calendar, VPN, AWS logs, the dual repository."
---

# Dual

The code is GitLab `dual/dual` on `git.datapizza.tech`.

## Accounts

Write as GitHub `MP281X` and GitLab `matteopaludgnach`. Preview tokens are read-only. In Discord, post only to his test channel, and only when asked.

## AWS

For an expired default profile, run `aws sso login --sso-session datapizza --use-device-code --no-browser`. Give the user the autofill URL once and end the turn.

## Jira and Google

Project `DOS`, board 1053, `https://datapizza.atlassian.net/browse/<key>`; the user’s account ID is `712020:87e4f57e-6b5d-40ab-8dfa-faf159ead71a`.

- **Tools.** DualOS signs in as a service account, so use the account ID instead of `currentUser()` or `@me` for “mine”. For “all issues”, paginate every status and assignee, including unassigned. `To Do` is `status = "To Do"`; `statusCategory` also returns Backlog.
- **Triage is read-only.** When choosing new work, rank unassigned To Do Epics, Tasks, Stories and Bugs by priority (P1 highest), size and fit with the code, and propose them. When the user tells you to take a ticket, only assign it to them and transition to Doing (21).
- **A ticket key** in a request, branch or commit: check the requirements against shipped code.
- **Google.** Read only the user’s work calendar and mail, `matteopaludgnach@datapizza.tech` (`google-api.*`, calendar `primary`), in `Europe/Rome`. Its sandbox has no `Intl`: convert by the zone’s offset.

## VPN

For GitLab access or a reconnect request only, probe from `worker`: `curl -fsS --max-time 5 https://git.datapizza.tech/users/sign_in >/dev/null`. Don’t reset a working session. If unreachable, reconnect below. Give the printed URL once, end the turn and probe again after confirmation.

```bash
openvpn3 session-manage --config datapizza --disconnect
openvpn3 session-start --config datapizza --background
# The authentication request can arrive after session-start returns.
timeout 55 bash -c 'until openvpn3 session-auth | rg -o "https://\S+"; do sleep 1; done'
```

## Preview

Dual’s T3 `preview` script serves production builds locally on `127.0.0.1` without watchers or Tailscale rewrites; `stop` stops the systemd unit and `settle` stops the unit and runs `bun run preview:destroy`. Expose a preview for remote/phone testing on demand as [Screens](../screens/SKILL.md#run-it) describes, never by rewriting Dual or with `sudo`. When Dual changes a rewritten line in the preview script, propose updating it via `t3_project_update`.

Each worktree’s preview keeps Postgres in its own container, labelled by Alchemy with stack `dualos-local`, stage `wt-<first 12 hex of the SHA-256 of the worktree’s real path>` and id `Postgres`; database and role are `dual` (`infra/saas/local.run.ts`, `scripts/preview.sh`). Query it read-only with the container’s own `psql`, without a host client or password:

```bash
root=$(cd "$(git rev-parse --show-toplevel)" && pwd -P)
stage="wt-$(printf '%s' "$root" | shasum -a 256 | cut -c 1-12)"
pg=$(docker ps -q --filter label=alchemy::stack=dualos-local --filter "label=alchemy::stage=$stage" --filter label=alchemy::id=Postgres)
docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "$pg" psql -U dual -d dual -X -c '\dt'
```

## Tracing

Add this to a development API or worker launch’s environment to send it to Scope; production PostHog configuration stays:

```bash
OTEL_RESOURCE_ATTRIBUTES="scope.runtime=server,scope.run.started_unix_nano=$(date +%s%N)" \
POSTHOG_PROJECT_TOKEN=scope-dev POSTHOG_OTLP_BASE_URL=https://scope.mp281x.xyz
```
