# Maintenance

A pass runs Update, Reconcile, and Check on `worker`, reporting only faults, unplaced items (one row each, colored by action, with owner and future rule), and denied steps. Omit all-interface listeners, T3 updates or deleted files waiting on user restart, and active caches. A refusal or failure skips only its step.

- **User-only:** `t3 update`, `t3 doctor --fix`, `t3 service restart`, reboots.
- **Never touch:** history (T3 DBs/logs, `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`, `~/.t3/userdata/providers/antigravity`), credentials, production data, running jobs, or worktrees of running threads.

## State

Protect resources still in use or owned by unsettled threads. Keep scratch outside a T3 worktree while touched or used in the last 24 hours.

- **Packages:** Debian required/important/standard; boot/disks (`linux-image-amd64`, `grub-efi-amd64`, `shim-signed`, `mdadm`, `lvm2`, `firmware-amd-graphics`, `firmware-realtek`); core (`openssh-server`, `sudo`, `ufw`, `unattended-upgrades`, `libatomic1`, `curl`, `git`, `ripgrep`, `jq`, `sqlite3`, `btop`, `unzip`, `fd-find`, `python-is-python3`, `python3-yaml`, `imagemagick`, `poppler-utils`, `libarchive-tools`, `xxd`, `yq`, `bubblewrap`); containers (`docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin`, `docker-compose-plugin`, `oras`, `qemu-user-binfmt`); CLIs/net (`gh`, `glab`, `tailscale`, `openvpn3-client`, `gnome-keyring`, `libsecret-tools`, `temurin-25-jre`); Chromium libs/fonts and `xvfb` from `t3 browser setup`. Apt sources on `trixie` (`gh` on `stable`): Debian + security/updates, Docker, GitHub CLI, Tailscale, OpenVPN 3, Adoptium.
- **Units & sysctl:** system units enabled by these packages + `pxe-bootfirst.service`, `tmp.mount` masked, `system.control` `MemoryLow` drop-ins; user units `deslop-*`, `deslop.slice`, `t3code.service` (`limits.conf`), `secret-service.service`, `minecraft.service`, `minecraft-console.socket`, plus package defaults; `/etc/sysctl.d`: `90-agents.conf`, `90-unprivileged-ports.conf`, `README.sysctl`.
- **Ports (`sudo ss -ltnup`):** `sshd` 22; Caddy TCP 80/443, UDP 443, admin `127.0.0.1`; Deploy apps `127.0.0.1:51xx`; T3 `127.0.0.1:3773` + `cloudflared`; `tailscaled`; Minecraft 25565.
- **Home:** `deslop`, `dual`, `minecraft`, `minecraft-backups`, `dumps`, `.deslop` (app folders, `.env`, `threads-backup`), `.aws`, `.cache`, `.claude`, `.claude.json` (prune `.claude.json.tmp.*`), `.codex`, `.config`, `.docker`, `.gemini`, `.local` (`bin`: `agy`, `claude`, `fd`), `.npm`, `.npmrc`, `.ssh`, `.t3`, `.vite-plus`, shell/git dotfiles. Leave `~/.gnupg`, `~/.agent-device`, `~/.expo`, `~/.alchemy` alone.
- **Docker:** `bridge`/`host`/`none`; containers, volumes, images, and build cache only while active.

## Update

- **Debian:** `sudo apt-get update`, `upgrade -y`, `autoremove -y`, `clean`; `vp upgrade`; `agy update`; `gh extension upgrade --all`; [AWS CLI](provisioning.md#aws-cli) (`--update`). Update `glab` `.deb` from GitLab's latest release permalink when newer.
- **T3 CLI:** match `t3 --version` to `activeVersion` in `~/.t3/runtime/service-state.json` via `vp install -g t3@<activeVersion>` (never newer).
- **Config:** `git -C ~/deslop pull --ff-only` (restore only verified harness formatting or `theme`/`[tui]` changes by path, preserve real changes for a PR), then rerun [Agent links](#agent-links).

## Reconcile

Remove undeclared recreatable state (previews, demos, scratch checkouts, stray containers/processes); restore missing setup from [Provisioning](provisioning.md). Preserve anything not known to be reproducible or backed up.

- **Packages & units:** `sudo apt-mark auto` undeclared manual packages + `autoremove --purge -y`, purge `rc` packages. Disable/remove undeclared units + `daemon-reload`. Restart system units holding deleted files (`sudo lsof -l +L1 -nP`), except `user@*.service`.
- **Ownership.** Match Git worktrees and running jobs to T3 paths and branches. Page `t3_thread_list` including subagents. If needed, read `orchestration_v2_projection_threads` without writing. An owner is unsettled while `payload_json.settledAt`, `archived_at` and `deleted_at` are null. Follow `payload_json.lineage.rootThreadId` to check for dependencies. An unsettled parent protects a separate settled child checkout only if it still uses it or needs its work. Keep shared checkouts until every owner settles. Preserve pending integrations, unique changes, published proof and uncertain cases.
- **Open work.** Before removing a checkout or branch, check all open heads and bases, including stack dependencies, with `pull_request_list` (all authors, every page). It only sees this thread’s repo. Skip removal on a repo mismatch or incomplete results. Recheck ownership and tips just before removal.
- **Worktrees & scratch.** Remove only idle, clean, unlocked secondary worktrees whose commits are integrated or safely preserved elsewhere. Check ignored files by name without reading secrets. Preserve checkouts with unverified ignored state, including `.env*`. Git can remove ignored files even without force. Run `git worktree remove` without force, then prune stale records. Apply the same safeguards to scratch checkouts untouched for over 24 hours.
- **Root checkouts & caches:** when no local thread uses `~/deslop` or `~/dual`, preview cleanup with `git clean -ndx` and remove only verified disposable paths. Keep `.env*` and unique files. Prune unused `ms-playwright`, `node-gyp`, `puppeteer`, `google-chrome-for-testing-headless` in `~/.cache`, `~/.npm/_npx`, `~/.bun` (when Dual is idle), old Claude versions in `~/.local/share/claude/versions`, old T3 versions (keep `activeVersion`, `ExecStart` launcher, and newer; skip during uncommitted update), `docker image/network/builder prune -a -f` (never `system prune`), and `pnpm store prune` when idle.
- **Previews & containers:** stop previews and remove `tailscale serve` routes / Deploy `remove_exposure` with no backing listener. Remove leftover `testcontainers-ryuk-*`, unnamed test Postgres and settled Dual Postgres/OpenSandbox containers and volumes only when reproducible and unused. Check parent and shared dependencies even between jobs. Keep data needed by any active or unsettled consumer.
- **Branches.** Fetch and prune. Only retire non-default branches authored solely by the user (`dev@mp281x.xyz` on GitHub, `matteopaludgnach@datapizza.tech` on GitLab) with no open work, unsettled owner or checkout. Require proof of integration into the default branch for that exact tip. Accept ancestry, a host-confirmed squash at the tip, or a superseded draft whose recorded SHA matches the tip and whose merged replacement demonstrably includes every change from it. A link alone proves nothing. Skip uncertain or changed tips. Delete one at a time. For remote deletion lease the inspected SHA with `git push --force-with-lease=refs/heads/BRANCH:SHA REMOTE :refs/heads/BRANCH`.

## Check

- **Disk & units:** `df -h`, `df -i`, `du -xhd1` (`~`, `/var/lib`, `/tmp`), `sudo lsof -l +L1 -nP`; `systemctl --failed` and `systemctl --user --failed` empty.
- **Docker, T3, sshd, VPN, MCP:** `docker info` works without `sudo`; `t3 --version` matches `activeVersion`, `t3 doctor --base-dir ~/.t3 --dry-run` prints "Nothing to repair", `t3 connect status` shows reachable; `sudo sshd -T` shows `usepam yes`, `passwordauthentication no`, `permitrootlogin no`; `git -C ~/dual ls-remote -q origin HEAD` succeeds; T3’s configured MCPs expose their tools. For a missing tool, distinguish a session routing failure from an upstream failure before changing configuration.
- **Agents:** `find ~/.claude/settings.json ~/.claude/CLAUDE.md ~/.claude/skills ~/.codex/config.toml ~/.codex/AGENTS.md ~/.codex/skills/{*,.system} ~/.gemini/AGENTS.md ~/.gemini/config/{skills,config.json,hooks.json} ~/.t3/userdata/providers/antigravity/*/{AGENTS.md,config/skills,config/config.json,config/hooks.json} -maxdepth 0 ! -type l` prints only `~/.codex/skills/.system`; `find -L ~/.claude/skills ~/.codex/skills ~/.gemini/config/skills -maxdepth 1 -type l` prints nothing; `~/deslop` clean on `main`.
- **T3 project scripts:** keep each project's `scripts` (`t3_project_update`) equal to `projectSettingsOverrides.<id>.defaultProjectScripts`; don't edit `projectScriptOverrides`.

## Agent links

Set T3’s Antigravity **Binary path** to `~/deslop/agents/gemini/agy`. It links missing settings in new T3 profiles on ACP startup and disables bundled ACP customizations.

Keep shared Claude and Go settings in `claude/settings.json`. Only Go needs its API endpoint, token, context limit and model catalog in T3. Keep CLI-only tool and prompt flags there. T3 overrides the thinking display unless explicitly set. Omit `AskUserQuestion` from both `--tools` lists. Only Claude supports `REPL` (Code Mode needs one-time terminal confirmation).

Run before switching Codex to its native prompt, after adding/removing a skill or when a harness replaces a link with a file (`~/.codex/skills` stays a real folder for `.system`).

```bash
set -eu
r=~/deslop/agents
mkdir -p ~/.claude ~/.codex/skills ~/.gemini/config
ln -sfn $r/claude/settings.json ~/.claude/settings.json
ln -sfn $r/preferences.md ~/.claude/CLAUDE.md
link_agent_skills() {
  if [ -d "$1" ] && [ ! -L "$1" ]; then
    backup=$(mktemp -d "$1.old.XXXXXXXX")
    mv -T "$1" "$backup/skills"
  fi
  ln -sfnT "$r/skills" "$1"
}
link_agent_skills ~/.claude/skills
find ~/.codex/skills -maxdepth 1 -type l -lname "$r/skills/*" ! -exec test -e {} \; -delete
ln -sfn $r/skills/* ~/.codex/skills/
ln -sfn $r/preferences.md ~/.codex/AGENTS.md
ln -sfn $r/codex/config.toml ~/.codex/config.toml
if [ "$(readlink ~/.codex/instructions.md)" = "$r/preferences.md" ] && ! grep -q '^model_instructions_file' ~/.codex/config.toml; then
  unlink ~/.codex/instructions.md
fi
if [ "$(readlink ~/.codex/rules/deny.rules)" = "$r/codex/deny.rules" ]; then unlink ~/.codex/rules/deny.rules; fi
ln -sfn $r/preferences.md ~/.gemini/AGENTS.md
link_agent_skills ~/.gemini/config/skills
ln -sfn $r/gemini/config.json ~/.gemini/config/config.json
ln -sfn $r/gemini/hooks.json ~/.gemini/config/hooks.json
# T3 links AGENTS.md and skills itself, but not these two settings files.
for d in ~/.t3/userdata/providers/antigravity/*; do
  [ -d "$d/config" ] || continue
  for file in config.json hooks.json; do
    target="$d/config/$file"
    if [ -e "$target" ] && [ ! -L "$target" ]; then
      echo "Preserved unexpected settings at $target" >&2
      continue
    fi
    ln -sfnT "$HOME/.gemini/config/$file" "$target"
  done
done
```

After merging agent changes, verify the installed revision in `~/deslop` and check these links after the update. Use the [read-only replays](../../../replays.md) in a fresh session of each affected harness to check the installed instructions.
