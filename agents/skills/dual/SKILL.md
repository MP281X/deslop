---
name: dual
description: 'Dual work: dual/dual on GitLab, DOS tickets and Jira, work calendar/mail, Datapizza VPN, AWS, preview and traces.'
---

# Dual

The code is GitLab `dual/dual` on `git.datapizza.tech`.

## Accounts

Write as GitHub `MP281X` and GitLab `matteopaludgnach`. Preview tokens are read-only. In Discord, post only to his test channel.

## AWS

The `aws` CLI reads Dual's resources; a write runs only after his "allow" for that command. An expired session of its default profile (see `worker`'s `provision.md#aws-cli`) needs `aws sso login --sso-session datapizza --use-device-code --no-browser`: give the user the autofill URL once and end the turn.

## Jira and Google

Project `DOS`, board 1053, `https://datapizza.atlassian.net/browse/<key>`; the user's account ID is `712020:87e4f57e-6b5d-40ab-8dfa-faf159ead71a`.

- **Tools.** Use Gateway’s `dualos__execute` to discover and call `atlassian-api.*`, never `acli`. It signs in as a service account, so use the account ID instead of `currentUser()` or `@me` for “mine”. Never add an assignee filter to “all issues”. `To Do` is `status = "To Do"`; `statusCategory` also returns Backlog. A slow or confusing step is a Dual defect: a numbered item for him to fix, with the command and what it printed.
- **Triage is read-only.** For status proposals compare ticket requirements with shipped code. When choosing new work, rank unassigned To Do Epics, Tasks, Stories and Bugs by priority (P1 highest), size and fit with the code, and propose them. Once the user approves, assign each to him and apply transition 21 to Doing: the only Jira writes.
- **A ticket key** in a request, branch or commit: read it and quote the requirements used.
- **Google.** The same `execute` reads, never writes, the user's work calendar and mail, `matteopaludgnach@datapizza.tech` (`google-api.*`, calendar `primary`), in `Europe/Rome`. Its sandbox has no `Intl`: convert by the zone's offset.

## VPN

For GitLab access or a reconnect request only, probe from `worker`: `curl -fsS --max-time 5 https://git.datapizza.tech/users/sign_in >/dev/null`. Don't reset a working session. If unreachable, show the full reconnect command below and wait for outside-repo approval. Give the printed URL once, end the turn and probe again after confirmation.

```bash
openvpn3 session-manage --config datapizza --disconnect
openvpn3 session-start --config datapizza --background
# The authentication request can arrive after session-start returns.
timeout 55 bash -c 'until openvpn3 session-auth | rg -o "https://\S+"; do sleep 1; done'
```

## Commands

Dual's own command for each step agents bypassed:

| Step               | Command                                                                    | Never                                           |
| ------------------ | -------------------------------------------------------------------------- | ----------------------------------------------- |
| Build the server   | `vp -C packages/server run build`                                          | bare `vp pack` or `tsrs`                        |
| App types          | `vp -C packages/server run codegen`; `vp run check:policies` checks them   | `bun packages/server/scripts/dual-app-types.ts` |
| Preview            | T3's saved `preview`, `stop` and `settle` scripts (`t3_project_read`)      | `.alchemy/prod.sh`                              |
| Chromium for tests | `bunx playwright install --with-deps --only-shell chromium`                | another install                                 |
| Before every push  | Verify, then the web/core browser acceptance, both from Dual's `AGENTS.md` | skipping the acceptance                         |

## Preview

The Dual project's `preview` script rewrites Dual's own preview stack to production builds without watchers, under the same stack and stage, so Dual's `stop` and `settle` still apply. When Dual changes a rewritten line, the script's check stops it: propose fixing the project script via `t3_project_update`, not editing Dual.

## Tracing

Add this to a development API or worker launch's environment to send it to Scope; production PostHog configuration stays:

```bash
OTEL_RESOURCE_ATTRIBUTES="scope.runtime=server,scope.run.started_unix_nano=$(date +%s%N)" \
POSTHOG_PROJECT_TOKEN=scope-dev POSTHOG_OTLP_BASE_URL=https://scope.mp281x.xyz
```
