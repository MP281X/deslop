---
name: server
description: 'Load for work on the machine itself: disk space, updates, failing services, old branches and worktrees, setup.'
---

# Server

Desired state of `worker` and sole source for the nightly run. A pass (on request or nightly) runs [Update](#update), [Threads](#threads), [Leftovers](#leftovers), [Reconcile](#reconcile), [Check](#check): install missing, remove undeclared recreatable state, recheck. Nightly fixes what it can and ends silently even on unfixed items (no report, question or message); it does not watch releases or uploads.

- **User-only:** `t3 update`, `t3 doctor --fix`, `t3 service restart`, reboots.
- **Never touch:** `~/dumps`, `~/minecraft`, `~/minecraft-backups`, live DBs (`~/.deslop/*`), app/service backups, production, credentials/keys, branch protections, agent history (T3 DBs/logs, `~/.deslop/threads-backup`, `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`, `~/.t3/userdata/providers/antigravity` except [Agent links](#agent-links) symlinks), project roots (`~/deslop`, `~/dual`, `~/dual-plugins`) beyond fetch and [Update](#update) fast-forward, anything made/used by an unsettled thread, running jobs, AWS CLI beyond its update.
- **When in doubt, leave it:** delete only items named recreatable here and unused, or owned [leftovers](#leftovers). Never run `docker volume prune` or `docker system prune`.

## Threads

- **Settle** (`t3_thread_organize`) when ≥1 PR merged, 0 open, nothing running/queued/scheduled in it or subagents (`t3_thread_list`, `list_scheduled_tasks`), and no open user question at the end. Never settle a planning thread (holds project/feature design or launched implementation threads). If unsure, leave it. Never archive or interrupt.
- **Names.** Rename cryptic, stale or truncated thread titles (`t3_thread_update`) and group names; give each group a distinct icon and color (`t3_thread_group`), keeping id and members.

## Leftovers

Branches, stashes, scratch checkouts/folders (home included), previews, containers, images, volumes and production-data copies belong to the threads that created them. Delete 7 days after the last maker thread was settled (`settledAt`), unmerged commits included. Standing permission covers only these; Never touch still wins.

- **Owner.** Thread whose commands created the item (or top thread above that subagent), not one merely mentioning it. Match branches via `branch`/PRs, containers via label, folders via T3 history (batch paths per query; `t3_thread_search` misses settled threads):

  ```bash
  sqlite3 -readonly ~/.t3/userdata/statev2.sqlite "SELECT thread_id, min(updated_at), max(updated_at), count(*) FROM orchestration_v2_projection_turn_items WHERE instr(payload_json, '<path>') > 0 GROUP BY thread_id ORDER BY 2"
  ```

  For multi-thread folders, judge each subfolder/file by its own makers. Silently leave items with no identifiable owner, or touched/mentioned by an unsettled thread in the last 7 days (ignore nightly/cleanup runs).

- **Inspect before deleting.** List all files including ignored/nested (`find <path> -type f`; in `node_modules`/`.git` check only credentials, keys, DBs, remote URLs). Leave the whole item if any check fails or anything is in use: open files (`sudo -n lsof +D <folder>`, `sudo -n lsof -- <file>`; empty=unused), preview, lock, open PR, merge or rebase. A credential/key keeps an entire checkout or T3 worktree; in a plain folder keep only that file. Dummy test keys and DB copy contents don't count. Remove symlinks, never targets.
- **Branches.** Only those authored entirely by the user (`dev@mp281x.xyz` / `matteopaludgnach@datapizza.tech`), non-default, no open PR or active checkout. Remote delete: `git push --force-with-lease=refs/heads/BRANCH:SHA REMOTE :refs/heads/BRANCH`.
- **T3 worktrees** (`~/.t3/worktrees`) are removed only by T3 `storageCleanup` (which skips tracked edits). 7 days after all using threads settle, run `git -C <wt> reset -q --hard`; delete nothing else inside.
- **Other checkouts.** `git worktree remove --force` for `~/deslop` or `~/dual` worktrees; else delete folder.

## State

- **Packages:** Debian required/important/standard; boot/disks (`linux-image-amd64`, `grub-efi-amd64`, `shim-signed`, `mdadm`, `lvm2`, `firmware-amd-graphics`, `firmware-realtek`); core (`openssh-server`, `sudo`, `ufw`, `unattended-upgrades`, `libatomic1`, `curl`, `git`, `ripgrep`, `jq`, `sqlite3`, `btop`, `unzip`, `fd-find`, `python-is-python3`, `python3-yaml`, `imagemagick`, `poppler-utils`, `libarchive-tools`, `xxd`, `yq`, `bubblewrap`); tools no-recommends (`python3-pil`, `rsync`, `psmisc`, `bc`, `ffmpeg`); containers (`docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin`, `docker-compose-plugin`, `oras`, `qemu-user-binfmt`); CLIs/net (`gh`, `glab`, `tailscale`, `openvpn3-client`, `gnome-keyring`, `libsecret-tools`, `temurin-25-jre`); Chromium libs/fonts + `xvfb` from `t3 browser setup`; [AWS CLI](references/setup.md#aws-cli) outside apt. Apt sources on `trixie` (`gh` on `stable`): Debian + security/updates, Docker, GitHub CLI, Tailscale, OpenVPN 3, Adoptium.
- **Units & sysctl:** package units + `pxe-bootfirst.service`, `tmp.mount` masked, `system.control` `MemoryLow` drop-ins; user units `deslop-*`, `deslop.slice`, `t3code.service` (`limits.conf`), `secret-service.service`, `minecraft.service`, `minecraft-console.socket`; `/etc/sysctl.d`: `90-agents.conf`, `90-unprivileged-ports.conf`, `README.sysctl`.
- **Ports (`sudo ss -ltnup`):** `sshd` 22; Caddy TCP 80/443, UDP 443, admin `127.0.0.1`; Deploy apps `127.0.0.1:51xx`; T3 `127.0.0.1:3773` + `cloudflared`; `tailscaled`; Minecraft 25565.
- **Home:** `deslop`, `dual`, `dual-plugins`, `minecraft`, `minecraft-backups`, `dumps`, `.deslop`, `.aws`, `.cache`, `.claude`, `.claude.json` (prune `.claude.json.tmp.*`), `.codex`, `.config`, `.docker`, `.gemini`, `.local` (`bin`: `agy`, `claude`, `fd`), `.npm`, `.npmrc`, `.ssh`, `.t3`, `.vite-plus`, dotfiles. Leave `~/.gnupg`, `~/.agent-device`, `~/.expo`, `~/.alchemy`.
- **Docker:** `bridge`/`host`/`none`; containers, volumes, images, build cache only while active.

## Update

- **System & CLIs:** `sudo apt-get update && sudo apt-get upgrade -y && sudo apt-get clean`; `vp upgrade`; `agy update`; `gh extension upgrade --all`; [AWS CLI](references/setup.md#aws-cli) (`--update`); update `glab` `.deb` from GitLab latest release permalink if newer.
- **T3 CLI:** match `t3 --version` to `activeVersion` in `~/.t3/runtime/service-state.json` via `vp install -g t3@<activeVersion>` (never newer).
- **Config:** if `~/deslop` is clean on `main`, `git -C ~/deslop pull --ff-only`, then rerun [Agent links](#agent-links).

## Reconcile

Unowned recreatable state; verify unused first.

- **Packages & units:** install missing declared packages (`sudo apt-get install -y --no-install-recommends`), `sudo apt-mark manual` declared ones, `sudo apt-mark auto` undeclared manual ones; verify `apt-get -s autoremove --purge` against [State](#state), run it, purge `rc` packages; disable undeclared units + `daemon-reload`; restart system units holding deleted files (`sudo lsof -l +L1 -nP`), except `user@*.service`.
- **Caches.** If idle and untouched 24h, prune unused `~/.cache/{ms-playwright,node-gyp,puppeteer,google-chrome-for-testing-headless}`, `~/.npm/_npx`, `~/.bun`, old Claude/T3 versions, `pnpm store prune`, `docker builder prune -a -f --filter until=24h`.
- **Previews & containers.** Stop orphaned previews, remove `tailscale serve` routes or Deploy exposures without backing listeners, remove unused testcontainers. Dual preview labels: `alchemy::stack=dualos-local`, `alchemy::stage=wt-<12 hex>` ([Dual](../dual/SKILL.md#preview)).
- **Git.** Fetch and prune each project root.

## Check

- **Disk & units:** `df -h`, `df -i`, `du -xhd1 ~ /var/lib /tmp`; `systemctl --failed` and `systemctl --user --failed` empty.
- **Services:** `docker info` without `sudo`; `t3 --version` matches `activeVersion`; `t3 doctor --base-dir ~/.t3 --dry-run` clean; `t3 connect status` reachable; `sudo sshd -T` keys-only; `git -C ~/dual ls-remote -q origin HEAD` succeeds; configured T3 MCPs expose tools.
- **Agents & scripts:** all [agent links](#agent-links) are symlinks (only `~/.codex/skills/.system` is a real dir); `~/deslop` clean on `main`; project scripts match `defaultProjectScripts`.

## Agent links

Run `~/deslop/agents/link.sh` after adding/removing skills or if a harness replaces a symlink with a file (saved to `~/.agents-replaced.*`). Links preferences, settings and skills for Claude, Codex, Gemini and T3 Nexus; `~/.codex/skills` stays a real dir for `.system`.

T3 Antigravity **Binary path**: `~/deslop/agents/gemini/agy` (links missing settings into new profiles). T3 Claude launch args: `--thinking-display omitted --exclude-dynamic-system-prompt-sections`, no custom `--tools`.
