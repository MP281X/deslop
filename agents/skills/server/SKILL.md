---
name: server
description: 'Load for work on the machine itself: disk space, updates, failing services, old branches and worktrees, setup.'
---

# Server

This file is the desired state of `worker` and the only source for the nightly run. A pass, on request or nightly, runs [Update](#update), [Threads](#threads), [Leftovers](#leftovers), [Reconcile](#reconcile) and [Check](#check): install what's missing, remove undeclared recreatable state and recheck. The nightly run fixes what it can and ends silently, even when something couldn't be fixed: no report, question or message. It doesn't watch releases or uploads.

- **User-only:** `t3 update`, `t3 doctor --fix`, `t3 service restart`, reboots.
- **Never touch:** `~/dumps`, `~/minecraft`, `~/minecraft-backups`, live databases (each app's folder in `~/.deslop`), backups an app or service makes itself, production, credentials and keys, branch protections, agent history (T3 DBs/logs, `~/.deslop/threads-backup`, `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`, `~/.t3/userdata/providers/antigravity`, apart from the [Agent links](#agent-links) config symlinks), project roots (`~/deslop`, `~/dual`, `~/dual-plugins`) beyond a fetch and [Update](#update)’s fast-forward, anything a thread that isn't settled made or uses, running jobs, and the AWS CLI beyond its update.
- **When in doubt, leave it:** remove something only when this file names it as recreatable and it is unused, or when it is an owned [leftover](#leftovers). Never run `docker volume prune` or `docker system prune`.

## Threads

- **Settle** (`t3_thread_organize`) a thread when at least one of its PRs is merged and none is open, nothing is running, queued or scheduled in it or its subagents (`t3_thread_list`, `list_scheduled_tasks`), and its last messages leave no question to the user open. Never settle a planning thread: one that holds a project's or feature's design or started implementation threads. If you can't tell, leave it. Never archive or interrupt a thread.
- **Names.** Rename cryptic, stale or truncated thread titles (`t3_thread_update`) and group names, and give each group an icon and a color of its own (`t3_thread_group`), keeping its id and members.

## Leftovers

Branches, stashes, scratch checkouts and folders (home folder included), previews, containers, images, volumes and copies of production data belong to the threads that made them. Delete them seven days after the last of those threads was settled (`settledAt`), unmerged commits included. The user gave standing permission for exactly these deletions; Never touch still wins.

- **Owner.** The thread whose commands made the item, or the top thread above that subagent, not one that only mentions it. Match branches by `branch` and PRs, containers by label, and folders in T3's history, several paths per query since it reads everything (`t3_thread_search` misses settled threads):

  ```bash
  sqlite3 -readonly ~/.t3/userdata/statev2.sqlite "SELECT thread_id, min(updated_at), max(updated_at), count(*) FROM orchestration_v2_projection_turn_items WHERE instr(payload_json, '<path>') > 0 GROUP BY thread_id ORDER BY 2"
  ```

  In a folder several threads filled, judge each subfolder and loose file by its own makers. Without asking or reporting, leave an item without an identifiable owner, or that an unsettled thread made part of or mentioned in the last seven days; nightly runs and cleanup checks don't count.

- **Look before deleting.** List every file, ignored and nested ones included (`find <path> -type f`; in `node_modules` and `.git` only possible credentials, keys and databases, and remote URLs). Leave the whole item if a check fails or anything is in use: open files (`sudo -n lsof +D <folder>`, `sudo -n lsof -- <file>`; no output means none), a preview, lock, open PR, merge or rebase. A credential or key keeps a whole checkout or T3 worktree; in a plain folder keep just that file and delete the rest. Made-up test keys and the contents of a database copy don't count. Remove links, never their targets.
- **Branches.** Only those authored entirely by the user (`dev@mp281x.xyz` / `matteopaludgnach@datapizza.tech`), not the default branch, without an open PR or a checkout in use. Lease remote deletes with `git push --force-with-lease=refs/heads/BRANCH:SHA REMOTE :refs/heads/BRANCH`.
- **T3 worktrees** (under `~/.t3/worktrees`) are removed only by T3's `storageCleanup`, which skips tracked edits. Once every thread that used one has been settled for seven days, clear them with `git -C <wt> reset -q --hard`. Delete nothing else inside.
- **Other checkouts.** `git worktree remove --force` for one of `~/deslop` or `~/dual`, otherwise delete the folder.

## State

- **Packages:** Debian required/important/standard; boot/disks (`linux-image-amd64`, `grub-efi-amd64`, `shim-signed`, `mdadm`, `lvm2`, `firmware-amd-graphics`, `firmware-realtek`); core (`openssh-server`, `sudo`, `ufw`, `unattended-upgrades`, `libatomic1`, `curl`, `git`, `ripgrep`, `jq`, `sqlite3`, `btop`, `unzip`, `fd-find`, `python-is-python3`, `python3-yaml`, `imagemagick`, `poppler-utils`, `libarchive-tools`, `xxd`, `yq`, `bubblewrap`); tools without recommends (`python3-pil`, `rsync`, `psmisc`, `bc`, `ffmpeg`); containers (`docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin`, `docker-compose-plugin`, `oras`, `qemu-user-binfmt`); CLIs/net (`gh`, `glab`, `tailscale`, `openvpn3-client`, `gnome-keyring`, `libsecret-tools`, `temurin-25-jre`); Chromium libs/fonts and `xvfb` from `t3 browser setup`; [AWS CLI](references/setup.md#aws-cli) outside apt. Apt sources on `trixie` (`gh` on `stable`): Debian + security/updates, Docker, GitHub CLI, Tailscale, OpenVPN 3, Adoptium.
- **Units & sysctl:** package units + `pxe-bootfirst.service`, `tmp.mount` masked, `system.control` `MemoryLow` drop-ins; user units `deslop-*`, `deslop.slice`, `t3code.service` (`limits.conf`), `secret-service.service`, `minecraft.service`, `minecraft-console.socket`; `/etc/sysctl.d`: `90-agents.conf`, `90-unprivileged-ports.conf`, `README.sysctl`.
- **Ports (`sudo ss -ltnup`):** `sshd` 22; Caddy TCP 80/443, UDP 443, admin `127.0.0.1`; Deploy apps `127.0.0.1:51xx`; T3 `127.0.0.1:3773` + `cloudflared`; `tailscaled`; Minecraft 25565.
- **Home:** `deslop`, `dual`, `dual-plugins`, `minecraft`, `minecraft-backups`, `dumps`, `.deslop`, `.aws`, `.cache`, `.claude`, `.claude.json` (prune `.claude.json.tmp.*`), `.codex`, `.config`, `.docker`, `.gemini`, `.local` (`bin`: `agy`, `claude`, `fd`), `.npm`, `.npmrc`, `.ssh`, `.t3`, `.vite-plus`, dotfiles. Leave `~/.gnupg`, `~/.agent-device`, `~/.expo`, `~/.alchemy` alone.
- **Docker:** `bridge`/`host`/`none`; containers, volumes, images and build cache only while active.

## Update

- **System & CLIs:** `sudo apt-get update && sudo apt-get upgrade -y && sudo apt-get clean`; `vp upgrade`; `agy update`; `gh extension upgrade --all`; [AWS CLI](references/setup.md#aws-cli) (`--update`); update `glab` `.deb` from GitLab’s latest release permalink when newer.
- **T3 CLI:** match `t3 --version` to `activeVersion` in `~/.t3/runtime/service-state.json` via `vp install -g t3@<activeVersion>` (never newer).
- **Config:** when `~/deslop` is clean on `main`, `git -C ~/deslop pull --ff-only`, then rerun [Agent links](#agent-links).

## Reconcile

Recreatable state that belongs to no thread. Check that nothing uses it first.

- **Packages & units:** install missing declared packages (`sudo apt-get install -y --no-install-recommends`) and `sudo apt-mark manual` declared ones; `sudo apt-mark auto` undeclared manual packages; check `apt-get -s autoremove --purge` against [State](#state), then run it and purge `rc` packages; disable undeclared units + `daemon-reload`; restart system units holding deleted files (`sudo lsof -l +L1 -nP`), except `user@*.service`.
- **Caches.** When idle and untouched for 24 hours, prune unused `~/.cache/{ms-playwright,node-gyp,puppeteer,google-chrome-for-testing-headless}`, `~/.npm/_npx`, `~/.bun`, old Claude/T3 versions, `pnpm store prune` and `docker builder prune -a -f --filter until=24h`.
- **Previews & containers.** Stop orphaned previews, remove `tailscale serve` routes or Deploy exposures with no backing listener, and remove unused testcontainers. A Dual preview's containers name their worktree: labels `alchemy::stack=dualos-local` and `alchemy::stage=wt-<12 hex>` (see [Dual](../dual/SKILL.md#preview)).
- **Git.** Fetch and prune in each project root.

## Check

- **Disk & units:** `df -h`, `df -i`, `du -xhd1 ~ /var/lib /tmp`; `systemctl --failed` and `systemctl --user --failed` empty.
- **Services:** `docker info` without `sudo`; `t3 --version` matches `activeVersion`; `t3 doctor --base-dir ~/.t3 --dry-run` clean; `t3 connect status` reachable; `sudo sshd -T` keys-only; `git -C ~/dual ls-remote -q origin HEAD` succeeds; configured T3 MCPs expose tools.
- **Agents & scripts:** verify all [agent links](#agent-links) are symlinks (only `~/.codex/skills/.system` is a real dir), `~/deslop` is clean on `main`, and project scripts match `defaultProjectScripts`.

## Agent links

Run `~/deslop/agents/link.sh` after adding or removing a skill, or if a harness replaces a symlink with a file: that file is kept in `~/.agents-replaced.*`. It links the preferences, settings and skills for Claude, Codex, Gemini and T3's Nexus profile; `~/.codex/skills` stays a real folder for `.system`.

T3's Antigravity **Binary path** is `~/deslop/agents/gemini/agy`, which links missing settings into new profiles. T3's Claude launch args are `--thinking-display omitted --exclude-dynamic-system-prompt-sections`, with no custom `--tools` list.
