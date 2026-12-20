# Maintenance

Runs on request or from the nightly Codex housekeeping schedule: a deep Update, Reconcile and Check on `worker` that cleans dead caches, containers, previews, packages and units, and deletes dead user-authored branches whose commits are already on the default branch, never other people’s commits or worktrees of unsettled threads. It reports only faults, unplaced items (one row each with owner and rule) and denied steps. T3’s `storageCleanup` handles settled clean worktrees, logs and artifacts after 2 days automatically — Reconcile only catches leftover unmanaged/dirty state.

- **User-only:** `t3 update`, `t3 doctor --fix`, `t3 service restart`, reboots.
- **Never touch:** history (T3 DBs/logs, `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`, `~/.t3/userdata/providers/antigravity`), credentials, production data, running jobs or worktrees of unsettled threads.

## State

Protect active resources and scratch untouched for under 24 hours.

- **Packages:** Debian required/important/standard; boot/disks (`linux-image-amd64`, `grub-efi-amd64`, `shim-signed`, `mdadm`, `lvm2`, `firmware-amd-graphics`, `firmware-realtek`); core (`openssh-server`, `sudo`, `ufw`, `unattended-upgrades`, `libatomic1`, `curl`, `git`, `ripgrep`, `jq`, `sqlite3`, `btop`, `unzip`, `fd-find`, `python-is-python3`, `python3-yaml`, `imagemagick`, `poppler-utils`, `libarchive-tools`, `xxd`, `yq`, `bubblewrap`); containers (`docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin`, `docker-compose-plugin`, `oras`, `qemu-user-binfmt`); CLIs/net (`gh`, `glab`, `tailscale`, `openvpn3-client`, `gnome-keyring`, `libsecret-tools`, `temurin-25-jre`); Chromium libs/fonts and `xvfb` from `t3 browser setup`. Apt sources on `trixie` (`gh` on `stable`): Debian + security/updates, Docker, GitHub CLI, Tailscale, OpenVPN 3, Adoptium.
- **Units & sysctl:** package units + `pxe-bootfirst.service`, `tmp.mount` masked, `system.control` `MemoryLow` drop-ins; user units `deslop-*`, `deslop.slice`, `t3code.service` (`limits.conf`), `secret-service.service`, `minecraft.service`, `minecraft-console.socket`; `/etc/sysctl.d`: `90-agents.conf`, `90-unprivileged-ports.conf`, `README.sysctl`.
- **Ports (`sudo ss -ltnup`):** `sshd` 22; Caddy TCP 80/443, UDP 443, admin `127.0.0.1`; Deploy apps `127.0.0.1:51xx`; T3 `127.0.0.1:3773` + `cloudflared`; `tailscaled`; Minecraft 25565.
- **Home:** `deslop`, `dual`, `minecraft`, `minecraft-backups`, `dumps`, `.deslop`, `.aws`, `.cache`, `.claude`, `.claude.json` (prune `.claude.json.tmp.*`), `.codex`, `.config`, `.docker`, `.gemini`, `.local` (`bin`: `agy`, `claude`, `fd`), `.npm`, `.npmrc`, `.ssh`, `.t3`, `.vite-plus`, dotfiles. Leave `~/.gnupg`, `~/.agent-device`, `~/.expo`, `~/.alchemy` alone.
- **Docker:** `bridge`/`host`/`none`; containers, volumes, images and build cache only while active.

## Update

- **System & CLIs:** `sudo apt-get update && sudo apt-get upgrade -y && sudo apt-get autoremove -y && sudo apt-get clean`; `vp upgrade`; `agy update`; `gh extension upgrade --all`; [AWS CLI](#aws-cli) (`--update`); update `glab` `.deb` from GitLab’s latest release permalink when newer.
- **T3 CLI:** match `t3 --version` to `activeVersion` in `~/.t3/runtime/service-state.json` via `vp install -g t3@<activeVersion>` (never newer).
- **Config:** `git -C ~/deslop pull --ff-only`, then rerun [Agent links](#agent-links).

## Reconcile

Remove undeclared recreatable state only; preserve anything unverified, active or owned by an unsettled thread (check `t3_thread_list` and open PRs via `pull_request_list` before removing any checkout or branch).

- **Packages & units:** `sudo apt-mark auto` undeclared manual packages + `autoremove --purge -y`, purge `rc` packages; disable undeclared units + `daemon-reload`; restart system units holding deleted files (`sudo lsof -l +L1 -nP`), except `user@*.service`.
- **Stray worktrees & caches:** remove only idle, unlocked, non-T3 or settled-and-abandoned dirty checkouts whose commits are proven integrated; check ignored `.env*` files by name first and run `git worktree remove` without force, then `git worktree prune`. When idle, prune unused `~/.cache/{ms-playwright,node-gyp,puppeteer,google-chrome-for-testing-headless}`, `~/.npm/_npx`, `~/.bun`, old Claude/T3 versions, `pnpm store prune`, and `docker image/network/builder prune -a -f` (never `system prune`).
- **Previews & containers:** stop orphaned previews, remove `tailscale serve` routes or Deploy exposures with no backing listener, and remove unused testcontainers / settled Dual preview containers and volumes.
- **Branches:** fetch and prune. Delete only user-authored non-default branches (`dev@mp281x.xyz` / `matteopaludgnach@datapizza.tech`) with no open PR, unsettled owner or checkout, and proven integration into default branch for that exact tip. Lease remote deletes with `git push --force-with-lease=refs/heads/BRANCH:SHA REMOTE :refs/heads/BRANCH`.

## Check

- **Disk & units:** `df -h`, `df -i`, `du -xhd1 ~ /var/lib /tmp`; `systemctl --failed` and `systemctl --user --failed` empty.
- **Services:** `docker info` without `sudo`; `t3 --version` matches `activeVersion`; `t3 doctor --base-dir ~/.t3 --dry-run` clean; `t3 connect status` reachable; `sudo sshd -T` keys-only; `git -C ~/dual ls-remote -q origin HEAD` succeeds; configured T3 MCPs expose tools.
- **Agents & scripts:** verify all agent links below are symlinks (only `~/.codex/skills/.system` is a real dir), `~/deslop` is clean on `main`, and project scripts match `defaultProjectScripts`.

## Agent links

Set T3’s Antigravity **Binary path** to `~/deslop/agents/gemini/agy`. It links missing settings in new T3 profiles on ACP startup and disables bundled ACP customizations.

Keep Claude settings in `claude/settings.json`; set T3’s Claude launch args to `--thinking-display omitted --exclude-dynamic-system-prompt-sections` (no custom `--tools` list).

`agents/skills/` holds `ui` and `worker`. Run after adding/removing a skill or if a harness replaces a symlink with a file (`~/.codex/skills` stays a real folder for `.system`):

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
if [ "$(readlink ~/.codex/instructions.md 2>/dev/null || true)" = "$r/preferences.md" ] && ! grep -q '^model_instructions_file' ~/.codex/config.toml; then
  unlink ~/.codex/instructions.md
fi
ln -sfn $r/preferences.md ~/.gemini/AGENTS.md
link_agent_skills ~/.gemini/config/skills
ln -sfn $r/gemini/config.json ~/.gemini/config/config.json
ln -sfn $r/gemini/hooks.json ~/.gemini/config/hooks.json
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

## Provisioning

From a Debian netinst, in order:

1. **Base.** Create `mp281x` with SSH key and locked password; passwordless sudo in `/etc/sudoers.d/99-mp281x-nopasswd` (`0440`); purge unused image packages (Ikoula: `nfs-common`, `rpcbind`, `vim`, `wget`, `AutoconfDownloader`, `/root/IkoulaRelease`), keeping `pxe-bootfirst.service`; `printf 'D /tmp 1777 root root 7d\n' | sudo tee /etc/tmpfiles.d/tmp.conf && sudo systemctl mask tmp.mount`.
2. **Packages.** Install [State](#state) packages and [AWS CLI](#aws-cli). Enable unattended upgrades (`/etc/apt/apt.conf.d/20auto-upgrades`); `mkdir -p ~/.local/bin && ln -sfn /usr/bin/fdfind ~/.local/bin/fd`; add `mp281x` to `docker` and restart `user@1000.service`; set `/etc/docker/daemon.json` to `{"live-restore": true, "ip": "127.0.0.1", "default-network-opts": {"bridge": {"com.docker.network.bridge.host_binding_ipv4": "127.0.0.1"}}}`.
3. **Git.** Set `rebase.updateRefs`, `rebase.autoSquash`, `rebase.autoStash`, `push.autoSetupRemote`, `fetch.prune`, `rerere.enabled` true; `diff.algorithm histogram`, `merge.conflictStyle zdiff3`, `init.defaultBranch main`. Identity by remote (`includeIf.hasconfig:remote.*.url:`): `MP281X <dev@mp281x.xyz>` for `github.com`, `Matteo Paludgnach <matteopaludgnach@datapizza.tech>` for `git.datapizza.tech`.
4. **Network.** `openvpn3 config-import --config <datapizza.ovpn> --name datapizza --persistent`; `sudo tailscale up --accept-routes --advertise-routes=<git.datapizza.tech IPv4>/32,<worker public IPv4>/32`; `sudo tailscale set --operator=mp281x`. Over tailnet: `ufw default deny incoming`, allow `in on tailscale0`, public TCP 80/443/25565 and UDP 443, then `ufw enable`. Set `net.ipv4.ip_unprivileged_port_start = 80` in `/etc/sysctl.d/90-unprivileged-ports.conf`.
5. **Shell.** `loginctl enable-linger mp281x`; `/etc/sysctl.d/90-agents.conf` (`fs.inotify.max_user_instances = 8192`, `fs.inotify.max_user_watches = 1048576`, `vm.swappiness = 10`); `LimitNOFILE=524288` in `t3code.service` drop-in; `MemoryLow=1G` on `user.slice`, `user-1000.slice`, `user@1000.service`; install Vite+ (`VP_HOME="$HOME/.vite-plus"`), Claude Code and Antigravity CLI; put `$HOME/.local/bin:$HOME/.vite-plus/bin` first on `PATH`; set `minimumReleaseAgeExclude: ["@deslop/*"]` in `~/.config/pnpm/config.yaml`.
6. **T3.** `vp install -g t3@nightly`, `t3 service install`, `t3 connect link --headless`, `t3 connect publish`, `t3 browser setup`, `sudo hostnamectl set-hostname worker`.
7. **Accounts.** Sign in to `gh`, `glab --hostname git.datapizza.tech`, `claude`, `codex --device-auth`, `agy acp --login` and AWS ([Dual](dual.md)). Run `gh auth setup-git`; clone repos; `t3 project add`; run [Agent links](#agent-links); configure [Keyring and MCP](#keyring-and-mcp); add an `ed25519` key to the Mac’s `authorized_keys`.
8. **SSH keys only** (after verifying key login): `/etc/ssh/sshd_config.d/10-keys-only.conf` (`UsePAM yes`, `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin no`, `X11Forwarding no`), `sudo sshd -t && sudo systemctl reload ssh`.

### Keyring and MCP

Enable T3’s MCP gateway. Register each `https://<host>/mcp` once with `t3_mcp_server_update`: `deploy`, `gateway`, `scope`, `stash` at `<name>.mp281x.xyz` (tailnet), `dualos` at `app.dualos.ai` and `mobbin` at `api.mobbin.com`. No harness registrations.

If DualOS rejects T3 registration, set `oauth.clientId` to a public client registered with `application_type: native`, `token_endpoint_auth_method: none` and `http://127.0.0.1/callback` (T3 varies port, not path).

```bash
mkdir -p ~/.config/systemd/user ~/.local/share/dbus-1/services
printf '%s\n' '[Unit]' 'Description=Secret Service for headless CLI sign-ins' '[Service]' \
  "ExecStart=/bin/sh -c 'printf headless | exec /usr/bin/gnome-keyring-daemon --foreground --replace --unlock --components=secrets'" \
  'Restart=on-failure' '[Install]' 'WantedBy=default.target' > ~/.config/systemd/user/secret-service.service
for f in /usr/share/dbus-1/services/*.secrets.service; do
  sed 's|^Exec=.*|Exec=/bin/false\nSystemdService=secret-service.service|' "$f" > ~/.local/share/dbus-1/services/"${f##*/}"
done
systemctl --user reload dbus.service && systemctl --user daemon-reload && systemctl --user enable --now secret-service.service
```

### AWS CLI

Install/update AWS CLI v2 Linux `x86_64` (`--update`). `~/.aws/config`:

```ini
[sso-session datapizza]
sso_start_url = https://datapizza.awsapps.com/start
sso_region = eu-west-1
sso_registration_scopes = sso:account:access

[default]
sso_session = datapizza
sso_account_id = 736979665822
sso_role_name = DualosOperator
region = eu-south-1
```
