# Maintenance

A pass runs Update, Reconcile, and Check on `worker`, reporting only faults, unplaced items (one row each, colored by action, with owner and future rule), and denied steps. Omit all-interface listeners, T3 updates or deleted files waiting on user restart, and active caches. A refusal or failure skips only its step.

- **User-only:** `t3 update`, `t3 doctor --fix`, `t3 service restart`, reboots.
- **Never touch:** history (T3 DBs/logs, `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`, `~/.t3/userdata/providers/antigravity`), credentials, production data, running jobs, or worktrees of running threads.

## State

Thread-owned worktrees, previews, containers, listeners, and `/tmp` files stay until settled; scratch outside a T3 worktree stays while touched/used in the last 24h.

- **Packages:** Debian required/important/standard; boot/disks (`linux-image-amd64`, `grub-efi-amd64`, `shim-signed`, `mdadm`, `lvm2`, `firmware-amd-graphics`, `firmware-realtek`); core (`openssh-server`, `sudo`, `ufw`, `unattended-upgrades`, `libatomic1`, `curl`, `git`, `ripgrep`, `jq`, `sqlite3`, `btop`, `unzip`, `fd-find`, `python-is-python3`, `python3-yaml`, `imagemagick`, `poppler-utils`, `libarchive-tools`, `xxd`, `yq`, `bubblewrap`); containers (`docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin`, `docker-compose-plugin`, `oras`, `qemu-user-binfmt`); CLIs/net (`gh`, `glab`, `tailscale`, `openvpn3-client`, `gnome-keyring`, `libsecret-tools`, `temurin-25-jre`); Chromium libs/fonts and `xvfb` from `t3 browser setup`. Apt sources on `trixie` (`gh` on `stable`): Debian + security/updates, Docker, GitHub CLI, Tailscale, OpenVPN 3, Adoptium.
- **Units & sysctl:** system units enabled by these packages + `pxe-bootfirst.service`, `tmp.mount` masked, `system.control` `MemoryLow` drop-ins; user units `deslop-*`, `deslop.slice`, `t3code.service` (`limits.conf`), `secret-service.service`, `minecraft.service`, `minecraft-console.socket`, plus package defaults; `/etc/sysctl.d`: `90-agents.conf`, `90-unprivileged-ports.conf`, `README.sysctl`.
- **Ports (`sudo ss -ltnup`):** `sshd` 22; Caddy TCP 80/443, UDP 443, admin `127.0.0.1`; Deploy apps `127.0.0.1:51xx`; T3 `127.0.0.1:3773` + `cloudflared`; `tailscaled`; Minecraft 25565.
- **Home:** `deslop`, `dual`, `minecraft`, `minecraft-backups`, `dumps`, `.deslop` (app folders, `.env`, `threads-backup`), `.aws`, `.cache`, `.claude`, `.claude.json` (prune `.claude.json.tmp.*`), `.codex`, `.config`, `.docker`, `.gemini`, `.local` (`bin`: `agy`, `claude`, `fd`), `.npm`, `.npmrc`, `.ssh`, `.t3`, `.vite-plus`, shell/git dotfiles. Leave `~/.gnupg`, `~/.agent-device`, `~/.expo`, `~/.alchemy` alone.
- **Docker:** `bridge`/`host`/`none`; containers, volumes, images, and build cache only while active.

## Update

- **Debian:** `sudo apt-get update`, `upgrade -y`, `autoremove -y`, `clean`; `vp upgrade`; `agy update`; `gh extension upgrade --all`; AWS CLI (`--update`). Update `glab` `.deb` from GitLab's latest release permalink when newer.
- **T3 CLI:** match `t3 --version` to `activeVersion` in `~/.t3/runtime/service-state.json` via `vp install -g t3@<activeVersion>` (never newer).
- **Config:** `git -C ~/deslop pull --ff-only` (only `git restore .` harness re-indent or `theme`/`[tui]` edits; real changes go in a PR), then rerun [Agent links](#agent-links).

## Reconcile

Remove undeclared recreatable state (previews, demos, scratch checkouts, stray containers/processes); restore missing setup from [provision.md](provision.md). Keep unknown un-recreatable files and ask once.

- **Packages & units:** `sudo apt-mark auto` undeclared manual packages + `autoremove --purge -y`, purge `rc` packages. Disable/remove undeclared units + `daemon-reload`. Restart system units holding deleted files (`sudo lsof -l +L1 -nP`), except `user@*.service`.
- **Worktrees & scratch:** a worktree stays while any thread with it as `worktreePath` (or that thread's `lineage.rootThreadId`) is unsettled (`settledAt`/`archived_at`/`deleted_at` null in `orchestration_v2_projection_threads`), or its branch has an open PR/MR. Otherwise stop its previews/processes, run `git worktree remove --force`, and `git worktree prune`. Remove `/tmp` or scratchpad checkouts with no process and untouched >24h.
- **Root checkouts & caches:** clean `~/deslop` and `~/dual` (`git clean -dx -f` keeping `.env`) when no local thread uses them. Prune unused `ms-playwright`, `node-gyp`, `puppeteer`, `google-chrome-for-testing-headless` in `~/.cache`, `~/.npm/_npx`, `~/.bun` (when Dual is idle), old Claude versions in `~/.local/share/claude/versions`, old T3 versions (keep `activeVersion`, `ExecStart` launcher, and newer; skip during uncommitted update), `docker image/network/builder prune -a -f` (never `system prune`), and `pnpm store prune` when idle.
- **Previews & containers:** stop previews and remove `tailscale serve` routes / Deploy `remove_exposure` with no backing listener. Remove Dual Postgres/OpenSandbox containers & volumes once their thread settles, plus leftover `testcontainers-ryuk-*` and unnamed test Postgres containers.
- **Branches:** in each repo, fetch/prune and check non-default local/remote tips authored solely by the user (`dev@mp281x.xyz` on GitHub, `matteopaludgnach@datapizza.tech` on GitLab) with no open PR/MR, unsettled thread, or worktree. Unlink merged/closed PRs. Before deleting a branch, check all open heads with T3’s `pull_request_list` (all authors, every page). It only sees this thread’s repo. Skip deletion if the repo differs or results are incomplete. One branch per command: `git branch -D` or `git push <remote> --delete <branch>`.

## Check

- **Disk & units:** `df -h`, `df -i`, `du -xhd1` (`~`, `/var/lib`, `/tmp`), `sudo lsof -l +L1 -nP`; `systemctl --failed` and `systemctl --user --failed` empty.
- **Docker, T3, sshd, VPN, Gateway:** `docker info` works without `sudo`; `t3 --version` matches `activeVersion`, `t3 doctor --base-dir ~/.t3 --dry-run` prints "Nothing to repair", `t3 connect status` shows reachable; `sudo sshd -T` shows `usepam yes`, `passwordauthentication no`, `permitrootlogin no`; `git -C ~/dual ls-remote -q origin HEAD` succeeds; `list_mcp_connections` all `Connected`.
- **Agents:** `find ~/.claude/settings.json ~/.claude/CLAUDE.md ~/.claude/skills ~/.codex/config.toml ~/.codex/AGENTS.md ~/.codex/rules/deny.rules ~/.codex/skills/{*,.system} ~/.gemini/AGENTS.md ~/.gemini/config/{skills,config.json,hooks.json} ~/.t3/userdata/providers/antigravity/*/{AGENTS.md,config/skills,config/config.json,config/hooks.json} -maxdepth 0 ! -type l` prints only `~/.codex/skills/.system`; `find -L ~/.claude/skills ~/.codex/skills ~/.gemini/config/skills -maxdepth 1 -type l` prints nothing; `~/deslop` clean on `main`.
- **T3 project scripts:** keep each project's `scripts` (`t3_project_update`) equal to `projectSettingsOverrides.<id>.defaultProjectScripts`; don't edit `projectScriptOverrides`.

## Agent links

Run before switching Codex to its native prompt, after adding/removing a skill or when a harness replaces a link with a file (`~/.codex/skills` stays a real folder for `.system`).

```bash
set -eu
r=~/deslop/agents
mkdir -p ~/.claude ~/.codex/rules ~/.codex/skills ~/.gemini/config
ln -sfn $r/claude/settings.json ~/.claude/settings.json
ln -sfn $r/preferences.md ~/.claude/CLAUDE.md
if [ -d ~/.claude/skills ] && [ ! -L ~/.claude/skills ]; then mv -T ~/.claude/skills ~/.claude/skills.old; fi
ln -sfn $r/skills ~/.claude/skills
find ~/.codex/skills -maxdepth 1 -type l -lname "$r/skills/*" ! -exec test -e {} \; -delete
ln -sfn $r/skills/* ~/.codex/skills/
ln -sfn $r/preferences.md ~/.codex/AGENTS.md
ln -sfn $r/codex/config.toml ~/.codex/config.toml
if [ "$(readlink ~/.codex/instructions.md)" = "$r/preferences.md" ] && ! grep -q '^model_instructions_file' ~/.codex/config.toml; then
  unlink ~/.codex/instructions.md
fi
ln -sfn $r/codex/deny.rules ~/.codex/rules/deny.rules
codex execpolicy check --rules ~/.codex/rules/deny.rules true
ln -sfn $r/preferences.md ~/.gemini/AGENTS.md
if [ -d ~/.gemini/config/skills ] && [ ! -L ~/.gemini/config/skills ]; then mv -T ~/.gemini/config/skills ~/.gemini/config/skills.old; fi
ln -sfn $r/skills ~/.gemini/config/skills
ln -sfn $r/gemini/config.json ~/.gemini/config/config.json
ln -sfn $r/gemini/hooks.json ~/.gemini/config/hooks.json
for d in ~/.t3/userdata/providers/antigravity/*; do
  [ -d "$d/config" ] || continue
  ln -sfn ~/.gemini/AGENTS.md "$d/AGENTS.md"
  ln -sfn ~/.gemini/config/skills "$d/config/skills"
  ln -sfn ~/.gemini/config/config.json "$d/config/config.json"
  ln -sfn ~/.gemini/config/hooks.json "$d/config/hooks.json"
done
```
