---
name: server
description: 'Load for work on the machine itself: disk space, updates, failing services, old branches and worktrees, setup.'
---

# Server

How `worker` stays clean and updated. Nightly runs all sections in order, fixes what it can, ends silently unless user action is needed; requests run needed sections only. Standing `handoff` and `approve` for nightly, strictly for what is named here.

## Limits

- **User-only:** `t3 update`, `t3 doctor --fix`, `t3 service restart`, reboots.
- **Never delete or change:**
  - backups/data: `~/dumps`, `~/minecraft`, `~/minecraft-backups`, `~/.deslop`, production
  - keys, sign-ins, branch protections
  - agent history: T3 DBs/logs, `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`, `~/.t3/userdata/providers/antigravity`
  - `~/deslop`, `~/dual`, `~/dual-plugins` beyond fetching and the pull below
  - unsettled-thread items, or running items not due below
- **Delete only** what this skill names; if unsure, leave it. Never `docker volume prune` or `docker system prune`.

## Update

- `sudo apt-get update && sudo apt-get upgrade -y && sudo apt-get clean`, `vp upgrade`, `agy update`, `gh extension upgrade --all`, [AWS CLI](references/setup.md#aws-cli), `glab` from GitLab's latest `.deb`.
- T3 CLI: `vp install -g t3@<activeVersion>` from `~/.t3/runtime/service-state.json`.
- Clean `~/deslop` on `main`: `git -C ~/deslop pull --ff-only && ~/deslop/agents/skills/server/scripts/link.sh`.
- `~/dumps/prod-db update`; fetch/prune the three repos.

## Threads

- Settle missed threads (merged PR with none open, child of settled parent, or PR-less thread in finished group) only when idle, unscheduled, no open question. Never settle a user-opened thread with an open PR, unsettled child or pending user page; never archive or interrupt.
- Rename cryptic, cut-off or stale threads and groups.

## Leftovers

On settle, T3 runs `settle` (removes preview + `worktree=<path>` containers/volumes). This handles the rest.

Branches, stashes, folders, previews, containers, images, volumes and data copies belong to the thread whose commands made them (not mentions). Delete 4 days after last owner/user thread settled (unmerged included); leave if owner unknown/unsettled. Nightly runs don't count as use. Judge shared-folder files individually.

```bash
sqlite3 -readonly ~/.t3/userdata/statev2.sqlite "SELECT thread_id, min(updated_at), max(updated_at), count(*) FROM orchestration_v2_projection_turn_items WHERE instr(payload_json, '<path>') > 0 GROUP BY thread_id ORDER BY 2"
```

- **Inspect first:** all files (ignored included) + `sudo -n lsof +D <folder>`. Leave if open, locked, mid-merge or on open PR. Real key keeps checkout (or plain-folder file). Delete links, never targets.
- **Previews/containers:** stop then delete; running doesn't protect due leftovers.
- **Branches:** only user commits (`dev@mp281x.xyz`, `matteopaludgnach@datapizza.tech`), never default or checked out. Remote: `git push --force-with-lease=refs/heads/BRANCH:SHA REMOTE :refs/heads/BRANCH`.
- **T3 & closed-PR worktrees:** T3 deletes clean worktrees. Flag every surviving merged/closed-PR worktree (clean, dirty or unowned) and stale Mac build/scratch dirs; never silently delete dirty, unowned or <4-day worktrees. At 4 days post-settle with known owner, `git -C <worktree> reset -q --hard` for T3 to remove.
- **Other checkouts:** `git worktree remove --force`, or delete folder.

## Match the list

Match [state.md](references/state.md): install missing, remove unlisted unused reproducible items; thread-made items follow Leftovers.

- **Packages:** `apt-mark manual` listed, `apt-mark auto` others, review `apt-get -s autoremove --purge`, then run.
- **Units:** disable unlisted; restart system units holding deleted files (`sudo lsof -l +L1 -nP`), never `user@*.service`.
- **Caches** untouched >1 day: `~/.cache/{ms-playwright,node-gyp,puppeteer,google-chrome-for-testing-headless}`, `~/.npm/_npx`, `~/.bun`, old Claude/T3 versions, `pnpm store prune`, `docker builder prune -a -f --filter until=24h`.
- **Routes:** remove dead `tailscale serve` routes and Deploy exposures (nothing listening); flag unlisted live `tailscale serve` routes without killing active ones whose owner is unsettled or <4 days.

## Check

- `df -h`, `df -i`, `systemctl --failed`, `systemctl --user --failed`.
- `docker info`, `t3 doctor --base-dir ~/.t3 --dry-run`, `t3 connect status`, `git -C ~/dual ls-remote -q origin HEAD`, T3 MCP servers list tools.
- **Logins:** `timeout 5s loginctl list-users >/dev/null` must pass even when `systemd-logind` owns its bus name. Count helper locks: `sudo find /run/systemd/inhibit -type f -exec grep -lFx "PID=$(systemctl show -p MainPID --value unattended-upgrades)" {} + | wc -l`.
  - Over 1 lock (bus-outage pileup): restart `unattended-upgrades.service` when no upgrade runs (check processes + `sudo fuser /run/unattended-upgrades.lock /var/lib/dpkg/lock{,-frontend}`, else defer).
  - If login probe still fails while system bus responds, restart `systemd-logind`. Recheck both after 10 s and 10 min (must pass, 1 lock).
- `sudo sshd -T` accepts keys only.
