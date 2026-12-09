# Maintenance

A pass runs Update, then Reconcile, then Check on `worker`, and the Mac's steps when it is on, then reports only what needs the user: faults, what it can't place and denied steps. What it can't place is one row per item, coloured by what happens to it (removed, asked, kept), with what uses it and the rule that would decide it next time. It never reports listeners on all interfaces, a T3 update or deleted files waiting on the user's restart, or caches in use. Remove with `rm -r` or `sudo rm -r`, never `-f`: Codex rejects any forced `rm` without asking. A refusal or failure skips only its step.

- **The user's.** `t3 update`, `t3 doctor --fix`, `t3 service restart` and reboots.
- **Never touch** history (T3's databases and logs, `~/.claude/projects`, `~/.codex/sessions`, `~/.gemini/antigravity-cli/conversations`, `~/.t3/userdata/providers/antigravity`), credentials, production data, running jobs or the worktrees of running threads. A settled thread's leftover processes are not jobs: stop them as in [Reconcile](#reconcile).

## State

`worker` holds only this. What a thread started (its worktree, preview, containers, listeners, files in `/tmp`) is its own until it settles; scratch outside its T3 worktree is its own only while something has touched or used it in the last 24 hours.

- **Packages.** `apt-mark showmanual` lists Debian's required, important and standard packages; `linux-image-amd64`, `grub-efi-amd64`, `shim-signed`, `mdadm`, `lvm2`, `firmware-amd-graphics`, `firmware-realtek` for boot and disks; `openssh-server`, `sudo`, `ufw`, `unattended-upgrades`, `libatomic1` (Node needs it), `curl`, `git`, `ripgrep`, `jq`, `sqlite3`, `btop`, `unzip`; agents' `fd-find`, `python-is-python3`, `python3-yaml`, `imagemagick`, `poppler-utils`, `libarchive-tools`, `xxd`, `yq`; `docker-ce`, `docker-ce-cli`, `containerd.io`, `docker-buildx-plugin`, `docker-compose-plugin`, `oras` and `qemu-user-binfmt`, with which Dual's browser acceptance builds and runs its arm64 image; `gh`, `glab`, `tailscale`, `openvpn3-client`, `gnome-keyring`, `libsecret-tools`; Minecraft's `temurin-25-jre`; the Chromium libraries and fonts and `xvfb` that `t3 browser setup` installs. Apt sources, each on `trixie` but GitHub CLI's on `stable`: Debian's, with `trixie-security` and `trixie-updates`, Docker, GitHub CLI, Tailscale, OpenVPN 3 (`https://packages.openvpn.net/openvpn3/debian`, key `https://packages.openvpn.net/packages-repo.gpg`), Adoptium.
- **System units.** The ones these packages enable and Ikoula's `pxe-bootfirst.service`; `tmp.mount` masked. `/etc/systemd/system` holds no other unit, mask or alias, `system.control` only the three `MemoryLow` drop-ins.
- **User units** in `~/.config/systemd/user`: Deploy's `deslop-*` units and `deslop.slice`, `t3code.service` with its `limits.conf` drop-in, `secret-service.service`, `minecraft.service` and `minecraft-console.socket`. Enabled besides these: only what installed packages enable (keyring, gcr, gpg, `ssh-agent`).
- **sysctl.** `/etc/sysctl.d` holds `90-agents.conf`, `90-unprivileged-ports.conf` and Debian's `README.sysctl`.
- **`/etc`** beyond what packages own and Debian generates (accounts, host keys, locale, fstab, network, apt keys and sources): only the files Setup writes. No backups (`*.old`, dated `ufw` rules, sed's `*e` copies) or leftovers of purged packages.
- **Ports** (`sudo ss -ltnup`): `sshd` on 22; Deploy's Caddy on TCP 80 and 443, UDP 443 and its admin port on `127.0.0.1`; Deploy's apps on `127.0.0.1:51xx`; T3 on `127.0.0.1:3773` and its Connect `cloudflared`; `tailscaled`; Minecraft on 25565.
- **Home.** `deslop`; `dual`; `minecraft`, whose live world is the folder named by `level-name` in the running service's `server.properties`; `~/minecraft-backups` holds the restore points named by the Minecraft README; `dumps`, his Dual production dumps, kept until he says; `.deslop` with one folder per app, some apps' `.env` and `threads-backup`, his archive of old machines' Claude, Codex and OpenCode history; `.aws`, `.cache`, `.claude`, `.claude.json` (not its half-written `.claude.json.tmp.*` copies), `.codex`, `.config`, `.docker`, `.gemini`, `.local` (its `bin` holds only the `agy`, `claude` and `fd` links/binaries), `.npm`, `.ssh`, `.t3`, `.vite-plus`; `.bashrc`, `.bash_history`, `.bash_logout`, `.profile`; `.gitconfig`, `.gitconfig-github`, `.gitconfig-datapizza`. `/root` holds only Debian's skeleton. Leave `~/.gnupg`, `~/.agent-device` logs, `~/.expo` and `~/.alchemy` alone; their tools recreate them.
- **Docker.** The `bridge`, `host` and `none` networks; containers, volumes, images and build cache only while their thread's preview, test run or build runs.

## Update

- **Debian.** `sudo apt-get update`, `upgrade -y`, `autoremove -y`, `clean`; `vp upgrade`; `agy update`; `gh extension upgrade --all`; the [AWS CLI](#aws-cli). glab: when `https://gitlab.com/api/v4/projects/gitlab-org%2Fcli/releases/permalink/latest` names a newer `tag_name`, download `https://gitlab.com/gitlab-org/cli/-/releases/<tag>/downloads/glab_<version>_linux_amd64.deb` and `sudo dpkg -i` it.
- **Mac.** `vp upgrade`; report a pending macOS update from `softwareupdate -l`.
- **T3 CLI.** When `t3 --version` differs from `activeVersion` in `~/.t3/runtime/service-state.json`, `vp install -g t3@<activeVersion>`, never newer: T3 updates only from its UI.
- **Configuration.** `git -C ~/deslop pull --ff-only`. When local changes block it, read `git -C ~/deslop diff -w`: `git -C ~/deslop restore .` only a harness's re-indent or its own settings (Claude's `theme`, Codex's `[tui]`), then pull again; a real change goes into a PR.

## Reconcile

Bring `worker` to [State](#state): remove what it doesn't declare, restore what is missing from [Setup and repair](#setup-and-repair). What it doesn't declare and nothing uses goes when it can be recreated: preview, demo and test data, scratch checkouts, containers, stray processes, agents' fallback branches and copies. Only what can't be recreated, such as an unknown backup, stays; ask the user once what it is and record the answer here as a rule, so later passes handle it without asking.

- **Packages.** `sudo apt-mark auto` undeclared manual packages, then `sudo apt-get autoremove --purge -y`; `sudo apt-get purge -y` the ones `dpkg -l` shows as `rc`.
- **Units.** `systemctl [--user] disable --now` and remove undeclared ones, then `daemon-reload`. `sudo systemctl restart` system units that `sudo lsof -l +L1 -nP` shows on deleted files, except `user@*.service`, which runs T3.

A thread owns a worktree through `worktreePath` in `orchestration_v2_projection_threads.payload_json`; `settledAt`, `archived_at` or `deleted_at` settles it. A delegate's worktree also belongs to its root thread (`lineage.rootThreadId`), which may still use it after the delegate settles: a worktree stays while any thread with it as `worktreePath`, or any such thread's root, is unsettled, or while its branch has an open PR or MR. Stop the worktree's previews as below. Recheck those threads, roots and PRs and that no process is using it, then use `git worktree remove --force`, uncommitted changes included, and `git worktree prune`. A checkout outside T3 or other scratch, in `/tmp` or a scratchpad, belongs to whatever process uses it: with none, and untouched for 24 hours, remove it, even while its thread is open, then `git worktree prune` in both repos. Stop processes whose working directory is a settled thread's worktree or scratchpad.

- **Root checkouts.** `~/deslop` and `~/dual` hold only their default branch: once no local thread runs in one, `git clean -dx` (with `-f`, which is Git's, not `rm`'s) what `git clean -ndx` lists, keeping `.env` files, then `git worktree prune`. Threads build in their own worktrees.
- **Tool caches**, when unused: `ms-playwright`, `node-gyp`, `puppeteer` and `google-chrome-for-testing-headless` in `~/.cache`, and `~/.npm/_npx`.
- **Claude versions.** `~/.local/share/claude/versions/<version>` except the one `claude --version` reports.
- **T3 versions.** Skip while `service-state.json` shows an uncommitted update. Keep `activeVersion`, the launcher named in `~/.config/systemd/user/t3code.service`'s `ExecStart`, and newer versions under `~/.t3/runtime/versions`.
- **Docker**, when no Docker or Compose build runs: `docker image prune -a -f`; unused networks with `docker network prune -f`; `docker builder prune -a -f`; never `docker system prune`.
- **pnpm**, when no install runs: `pnpm store prune`.
- **Previews.** Match the unit's working directory to its T3 worktree or thread scratchpad. Stop a finished thread's preview with its `tailscale serve` route, even if its worktree is already gone. Remove `tailscale serve` routes with no backing listener, and Deploy exposures (`remove_exposure`) on a scratch port with none, without reporting them.
- **Preview containers.** Match Dual's Postgres and OpenSandbox containers to their stage, which is derived from the preview worktree's absolute path; confirm the origin from the sandbox's bind mount. When no running thread's worktree or scratchpad uses the stage, remove its containers and volumes. Remove leftover `testcontainers-ryuk-*` and finished test runs' unnamed Postgres containers.
- **Branches.** In either repo, fetch and prune the remote, and identify its default branch from the remote's HEAD. Consider local and remote tips separately, never the default branch. For each tip, require `git log <remote-default>..<tip> --format=%ae` to be empty or only the user's author email for that remote: `dev@mp281x.xyz` on GitHub, `matteopaludgnach@datapizza.tech` on GitLab. A remote tip also needs `git log -1 --format=%ae <tip>` to be his: others' remote branches stay, merged or not. Check the host for open PRs from the branch (GitLab's with `glab`), T3 for unsettled threads, delegates and their root threads using it, and Git for any checkout of it, T3's or not. A failed query keeps the branch. Unlink any merged or closed PR from its thread. Delete one branch per command, and in that command first ask the host again: delete only when `gh pr list --head <branch> --state open --json number -q length` prints `0` (`glab mr list --source-branch <branch>` lists none), so a slip in the list can't reach a branch with an open PR. Delete with `git branch -D` locally or `git push <remote> --delete <branch>` remotely. This approved remote deletion is an exception to pushing only your own branch; a guard refusal still stops the step.

- **Mac caches**, only when unused, and Vite+ and Node versions other than the active ones under `~/.vite-plus`:

```bash
find ~/Library/Caches -maxdepth 1 -type d \( -iname '*updater*' -o -name '*.ShipIt' -o -name 'com.apple.Safari*' -o -name 'com.t3tools.t3code*' \) -exec rm -r -- {} +
find "$HOME/Library/Application Support" -maxdepth 2 -path '*/t3code*/*' \( -name Cache -o -name 'Code Cache' \) -exec rm -r -- {} +
find ~/.vite-plus -maxdepth 1 -name '[0-9]*' ! -name "$(readlink ~/.vite-plus/current)" -exec rm -r -- {} +
find ~/.vite-plus/js_runtime/node -mindepth 1 -maxdepth 1 ! -name "$(node --version | cut -c2-)*" ! -name index_cache.json -exec rm -r -- {} +
rm -r ~/Library/Caches/Google/Chrome ~/.npm ~/.vite-plus/package_manager
```

## Check

- **Disk.** `df -h` and `df -i` per mount; `du -xhd1` under the home, `/var/lib` and `/tmp`; `sudo lsof -l +L1 -nP` for deleted-but-open files.
- **Units.** `systemctl --failed` and `systemctl --user --failed` are empty.
- **Docker.** `docker info` runs without `sudo`; otherwise T3 started before `mp281x` joined `docker`, and the reboot is the user's.
- **Agents.** `find ~/.claude/settings.json ~/.claude/CLAUDE.md ~/.claude/skills ~/.codex/config.toml ~/.codex/instructions.md ~/.codex/rules/deny.rules ~/.codex/skills/{*,.system} ~/.gemini/AGENTS.md ~/.gemini/config/{skills,config.json,hooks.json} ~/.t3/userdata/providers/antigravity/*/config/{config.json,hooks.json} -maxdepth 0 ! -type l` prints only `~/.codex/skills/.system`; `find -L ~/.claude/skills ~/.codex/skills ~/.gemini/config/skills -maxdepth 1 -type l` prints nothing; `~/deslop` is clean on current `main`.
- **T3.** `t3 --version` equals `activeVersion`; `t3 doctor --base-dir ~/.t3 --dry-run` prints "Nothing to repair"; `t3 connect status` ends "✓ Other devices can reach this machine".
- **sshd.** `sudo sshd -T` shows `usepam yes`, `passwordauthentication no`, `permitrootlogin no`.
- **VPN.** `git -C ~/dual ls-remote -q origin HEAD` succeeds; otherwise Dual's [VPN](dual.md#vpn).
- **Gateway.** `list_mcp_connections` shows every server `Connected`; report one that isn't, a signed-out one with its sign-in for the user.

## Setup and repair

### Debian machine

From a Debian netinst, in order:

1. **Base.** The `mp281x` user, with the other machines' SSH key and a locked password; passwordless sudo in `/etc/sudoers.d/99-mp281x-nopasswd` (0440); purge what the host's image adds but nothing uses (on Ikoula: `nfs-common`, `rpcbind`, `vim`, `wget`, its `AutoconfDownloader` unit and `/root/IkoulaRelease`), keeping `pxe-bootfirst.service`, which Ikoula's panel needs to reinstall or rescue the machine; `printf 'D /tmp 1777 root root 7d\n' | sudo tee /etc/tmpfiles.d/tmp.conf && sudo systemctl mask tmp.mount`.
2. **Packages.** [State](#state)'s packages from its apt sources, and the [AWS CLI](#aws-cli). Then `printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' | sudo tee /etc/apt/apt.conf.d/20auto-upgrades`, without which `unattended-upgrades` installs nothing; `mkdir -p ~/.local/bin && ln -sfn /usr/bin/fdfind ~/.local/bin/fd`; `mp281x` in `docker`, then `sudo systemctl restart user@1000.service`, so the user's services get the group; `/etc/docker/daemon.json`: `{"live-restore": true, "ip": "127.0.0.1", "default-network-opts": {"bridge": {"com.docker.network.bridge.host_binding_ipv4": "127.0.0.1"}}}`.
3. **Git.** `rebase.updateRefs`, `rebase.autoSquash`, `rebase.autoStash`, `push.autoSetupRemote`, `fetch.prune`, `rerere.enabled` true; `diff.algorithm histogram`, `merge.conflictStyle zdiff3`, `init.defaultBranch main`. Identity by remote, through `includeIf.hasconfig:remote.*.url:` on the https, `git@` and `ssh://` URLs of each host: `MP281X <dev@mp281x.xyz>` for `github.com`, `Matteo Paludgnach <matteopaludgnach@datapizza.tech>` for `git.datapizza.tech`.
4. **Network.** `openvpn3 config-import --config <datapizza.ovpn> --name datapizza --persistent`; `sudo tailscale up --accept-routes --advertise-routes=<git.datapizza.tech's IPv4>/32,<worker's public IPv4>/32`, both approved in the admin console: GitLab for every device, and the apps over the tailnet, where Auth knows the device; `sudo tailscale set --operator=mp281x`. Then, over the tailnet, `ufw default deny incoming`, allowing everything `in on tailscale0` and publicly only TCP 80, 443 and 25565 and UDP 443, for production and Minecraft, and `ufw enable`. `printf 'net.ipv4.ip_unprivileged_port_start = 80\n' | sudo tee /etc/sysctl.d/90-unprivileged-ports.conf && sudo sysctl --system`, so Deploy's Caddy binds 80 and 443 as the user.
5. **Shell.** `loginctl enable-linger mp281x`; `/etc/sysctl.d/90-agents.conf` with `fs.inotify.max_user_instances = 8192`, `fs.inotify.max_user_watches = 1048576` (parallel dev servers and watchers ran out) and `vm.swappiness = 10` (swap only as a last resort), then `sudo sysctl --system`; `LimitNOFILE=524288` in a `t3code.service` drop-in, since agents inherit its 1,024 open files; an empty `/etc/motd` and non-executable `/etc/update-motd.d/*`; for the apps' `deslop.slice` to keep its first gigabyte, every slice above it carries the same protection: `sudo systemctl set-property <unit> MemoryLow=1G` for `user.slice`, `user-1000.slice` and `user@1000.service`; Vite+ with `VP_HOME="$HOME/.vite-plus"`, Claude Code; `~/.bashrc`'s first lines put `$HOME/.local/bin:$HOME/.vite-plus/bin` on `PATH`; `~/.config/pnpm/config.yaml`: `minimumReleaseAgeExclude: ["@deslop/*"]`.
6. **T3.** `vp install -g t3@nightly`, `t3 service install`, `t3 connect link --headless`, `t3 connect publish`, `t3 browser setup`, `sudo hostnamectl set-hostname worker`, the name previews and the tailnet take.
7. **Accounts.** Give the user each sign-in link: `gh auth login`, `glab auth login --hostname git.datapizza.tech`, `claude auth login`, `codex login --device-auth`, `agy acp --login`, [AWS](dual.md#aws). Then `gh auth setup-git`, `gh extension install github/gh-stack`; clone both repositories; `t3 project add --title <name> <path>`; [agent links](#agent-configuration-links); [keyring and MCP](#keyring-and-mcp); an `ssh-keygen -t ed25519` key of its own in the Mac's `authorized_keys`, for the device tools.
8. **Keys only**, once a key login from another machine succeeds: `/etc/ssh/sshd_config.d/10-keys-only.conf` with `UsePAM yes`, `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin no`, `X11Forwarding no`; `sudo sshd -t`, then `sudo systemctl reload ssh`.

### Agent configuration links

Also after a harness replaced a link with a file. `~/.codex/skills` stays a real folder for Codex's `.system`. T3's Antigravity profile links `AGENTS.md`, `config/skills`, `config/skills.json` and `config/mcp_config.json` automatically; `config/{config,hooks}.json` are linked below.

```bash
r=~/deslop
mkdir -p ~/.claude ~/.codex/rules ~/.codex/skills ~/.gemini/config
ln -sfn $r/.claude/settings.json ~/.claude/settings.json
ln -sfn $r/.claude/preferences.md ~/.claude/CLAUDE.md
rm -f ~/.claude/agents/pair.md
[ -L ~/.claude/skills ] || mv ~/.claude/skills ~/.claude/skills.old 2>/dev/null
ln -sfn $r/.claude/skills ~/.claude/skills
find ~/.codex/skills -maxdepth 1 -type l -delete
ln -sfn ~/.claude/skills/* ~/.codex/skills/
ln -sfn $r/.codex/global-config.toml ~/.codex/config.toml
ln -sfn $r/.claude/preferences.md ~/.codex/instructions.md
ln -sfn $r/.codex/rules/deny.rules ~/.codex/rules/deny.rules
codex execpolicy check --rules ~/.codex/rules/deny.rules true
ln -sfn $r/.claude/preferences.md ~/.gemini/AGENTS.md
[ -L ~/.gemini/config/skills ] || mv ~/.gemini/config/skills ~/.gemini/config/skills.old 2>/dev/null
ln -sfn $r/.claude/skills ~/.gemini/config/skills
ln -sfn $r/.gemini/config.json ~/.gemini/config/config.json
ln -sfn $r/.gemini/hooks.json ~/.gemini/config/hooks.json
for d in ~/.t3/userdata/providers/antigravity/*/config; do
  [ -d "$d" ] || continue
  ln -sfn ~/.gemini/config/config.json "$d/config.json"
  ln -sfn ~/.gemini/config/hooks.json "$d/hooks.json"
done
```

### T3 settings

Keep each project's `scripts` (`t3_project_update`) equal to `projectSettingsOverrides.<id>.defaultProjectScripts`; never edit `projectScriptOverrides`.

### Mac

Only T3, Xcode and Vite+, whose Node T3's device tools need; no agents or apps. `curl -fsSL https://vite.plus | bash`; `~/.zshenv` exports `PATH="$HOME/.local/bin:$HOME/.vite-plus/bin:$PATH"` and `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`. Xcode: `open "macappstore://apps.apple.com/app/id497799835"`.

### Keyring and MCP

MCP is set once, in T3 (`t3_mcp_server_update`): one `gateway` server at `https://gateway.mp281x.xyz/mcp`, which every agent gets; no harness config holds its own. Gateway needs no login: Auth names this machine's tailnet owner.

```bash
mkdir -p ~/.config/systemd/user ~/.local/share/dbus-1/services
printf '%s\n' '[Unit]' 'Description=Secret Service for headless CLI sign-ins' '[Service]' \
  "ExecStart=/bin/sh -c 'printf headless | exec /usr/bin/gnome-keyring-daemon --foreground --replace --unlock --components=secrets'" \
  'Restart=on-failure' '[Install]' 'WantedBy=default.target' > ~/.config/systemd/user/secret-service.service
# The packaged activation file, pointed at the unlocked unit
for f in /usr/share/dbus-1/services/*.secrets.service; do
  sed 's|^Exec=.*|Exec=/bin/false\nSystemdService=secret-service.service|' "$f" > ~/.local/share/dbus-1/services/"${f##*/}"
done
systemctl --user reload dbus.service && systemctl --user daemon-reload && systemctl --user enable --now secret-service.service
```

### AWS CLI

AWS CLI v2's Linux x86_64 installer, with `--update` to update. Its sign-in is Dual's [AWS](dual.md#aws) session. `~/.aws/config`:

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
