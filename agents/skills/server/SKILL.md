---
name: server
description: 'Load for work on the machine itself: disk space, updates, failing services, old branches and worktrees, setup.'
---

# Server

How `worker` stays clean and up to date. The nightly run does every section in order, fixes what it can and ends without a message. A request does only the sections it needs. This is the user's standing `proceed` and `approve` for the nightly run, for what is named here and nothing else.

## Limits

- **Only the user runs** `t3 update`, `t3 doctor --fix`, `t3 service restart` and reboots.
- **Never delete or change**
  - backups and data: `~/dumps`, `~/minecraft`, `~/minecraft-backups`, `~/.deslop`, production
  - keys, sign-ins and branch protections
  - agent history: T3's databases and logs, `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`, `~/.t3/userdata/providers/antigravity`
  - `~/deslop`, `~/dual` and `~/dual-plugins`, beyond fetching and the pull below
  - anything an unsettled thread made or used, and anything running that isn't a leftover due below
- **Delete only** what this skill names. If you are unsure, leave it. Never `docker volume prune` or `docker system prune`.

## Update

- `sudo apt-get update && sudo apt-get upgrade -y && sudo apt-get clean`, `vp upgrade`, `agy update`, `gh extension upgrade --all`, the [AWS CLI](references/setup.md#aws-cli), and `glab` from GitLab's latest `.deb`.
- T3's command follows its service: `vp install -g t3@<activeVersion>`, from `~/.t3/runtime/service-state.json`.
- If `~/deslop` is clean on `main`: `git -C ~/deslop pull --ff-only`, then `~/deslop/agents/skills/server/scripts/link.sh`.
- `~/dumps/prod-db update` brings the production copy to production's migrations.
- Fetch and prune the three project folders.

## Threads

- Settle the threads T3 missed on merge: a merged PR and none open, a child thread whose parent is settled, or a thread that ended without a PR in a finished group. Only if nothing in it runs or is scheduled and it doesn't end with a question. Never settle a thread the user opened while it has an open PR, an unsettled thread it started, or a page that waits for the user's answer or word, and never archive or interrupt a thread.
- Rename threads and groups whose name is cryptic, cut off or out of date.

## Leftovers

When a thread settles, T3 runs the project's `settle` script, which deletes its preview and every container and volume labelled `worktree=<path>`. This is for the rest.

Branches, stashes, folders, previews, containers, images, volumes and data copies belong to the thread whose commands made them, not to one that only mentions them. Delete them 4 days after the last thread that made or used them was settled, unmerged work included. If you can't find that thread, or one is still unsettled, leave them. Nightly runs don't count as use. In a shared folder, judge each file by its own threads.

```bash
sqlite3 -readonly ~/.t3/userdata/statev2.sqlite "SELECT thread_id, min(updated_at), max(updated_at), count(*) FROM orchestration_v2_projection_turn_items WHERE instr(payload_json, '<path>') > 0 GROUP BY thread_id ORDER BY 2"
```

- **Look inside first:** every file, ignored ones too, and `sudo -n lsof +D <folder>`. Leave it if anything is open, locked, mid-merge or on an open PR. A real key keeps the whole checkout, or just that file in a plain folder. Delete a link, never what it points to.
- **Previews and containers:** stop them, then delete them. That they still run doesn't protect them.
- **Branches:** only if every commit is the user's (`dev@mp281x.xyz`, `matteopaludgnach@datapizza.tech`), and never the default one or one checked out somewhere. On the remote: `git push --force-with-lease=refs/heads/BRANCH:SHA REMOTE :refs/heads/BRANCH`.
- **T3's worktrees:** T3 deletes them, except those with uncommitted edits. After the 4 days, run `git -C <worktree> reset -q --hard` and leave the rest to T3.
- **Other checkouts:** `git worktree remove --force`, or delete the folder.

## Match the list

Make the machine match [state.md](references/state.md): install what is missing, remove what isn't listed, is unused and can be made again. What a thread made is a leftover: the section above decides.

- **Packages:** `apt-mark manual` the listed ones and `apt-mark auto` the others, read `apt-get -s autoremove --purge`, then run it.
- **Units:** disable unlisted ones. Restart system units that hold deleted files (`sudo lsof -l +L1 -nP`), never `user@*.service`.
- **Caches** untouched for a day: `~/.cache/{ms-playwright,node-gyp,puppeteer,google-chrome-for-testing-headless}`, `~/.npm/_npx`, `~/.bun`, old Claude and T3 versions, `pnpm store prune`, `docker builder prune -a -f --filter until=24h`.
- **Routes:** remove `tailscale serve` routes and Deploy exposures with nothing listening behind them.

## Check

- `df -h`, `df -i`, `systemctl --failed` and `systemctl --user --failed`.
- `docker info`, `t3 doctor --base-dir ~/.t3 --dry-run`, `t3 connect status`, `git -C ~/dual ls-remote -q origin HEAD`, and T3's MCP servers show their tools.
- **Logins:** `timeout 5s loginctl list-users >/dev/null` must answer even when `systemd-logind` owns its bus name. Count the shutdown helper's locks too: `sudo find /run/systemd/inhibit -type f -exec grep -lFx "PID=$(systemctl show -p MainPID --value unattended-upgrades)" {} + | wc -l`.
  - After a bus outage the helper can pile up locks until logind hangs. More than one: restart `unattended-upgrades.service` first, only when no upgrade is running (check processes and `sudo fuser /run/unattended-upgrades.lock /var/lib/dpkg/lock{,-frontend}`; otherwise defer).
  - If the login probe still fails but the system bus responds, restart `systemd-logind`. After either restart repeat both checks after 10 seconds and 10 minutes: calls must work and the helper must stay at one lock.
- `sudo sshd -T` accepts keys only.
