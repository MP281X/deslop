# Setup

Building `worker` again from nothing. The nightly run needs only [AWS CLI](#aws-cli) from here; what must be installed is in [Maintenance](maintenance.md#state).

## Provisioning

From a Debian netinst, in order:

1. **Base.** Create `mp281x` with SSH key and locked password; passwordless sudo in `/etc/sudoers.d/99-mp281x-nopasswd` (`0440`); purge unused image packages (Ikoula: `nfs-common`, `rpcbind`, `vim`, `wget`, `AutoconfDownloader`, `/root/IkoulaRelease`), keeping `pxe-bootfirst.service`; `printf 'D /tmp 1777 root root 7d\n' | sudo tee /etc/tmpfiles.d/tmp.conf && sudo systemctl mask tmp.mount`.
2. **Packages.** Install [State](maintenance.md#state) packages and [AWS CLI](#aws-cli). Enable unattended upgrades (`/etc/apt/apt.conf.d/20auto-upgrades`); `mkdir -p ~/.local/bin && ln -sfn /usr/bin/fdfind ~/.local/bin/fd`; add `mp281x` to `docker` and restart `user@1000.service`; set `/etc/docker/daemon.json` to `{"live-restore": true, "ip": "127.0.0.1", "default-network-opts": {"bridge": {"com.docker.network.bridge.host_binding_ipv4": "127.0.0.1"}}}`.
3. **Git.** Set `rebase.updateRefs`, `rebase.autoSquash`, `rebase.autoStash`, `push.autoSetupRemote`, `fetch.prune`, `rerere.enabled` true; `diff.algorithm histogram`, `merge.conflictStyle zdiff3`, `init.defaultBranch main`. Identity by remote (`includeIf.hasconfig:remote.*.url:`): `MP281X <dev@mp281x.xyz>` for `github.com`, `Matteo Paludgnach <matteopaludgnach@datapizza.tech>` for `git.datapizza.tech`.
4. **Network.** `openvpn3 config-import --config <datapizza.ovpn> --name datapizza --persistent`; `sudo tailscale up --accept-routes --advertise-routes=<git.datapizza.tech IPv4>/32,<worker public IPv4>/32`; `sudo tailscale set --operator=mp281x`. Over tailnet: `ufw default deny incoming`, allow `in on tailscale0`, public TCP 80/443/25565 and UDP 443, then `ufw enable`. Set `net.ipv4.ip_unprivileged_port_start = 80` in `/etc/sysctl.d/90-unprivileged-ports.conf`.
5. **Shell.** `loginctl enable-linger mp281x`; `/etc/sysctl.d/90-agents.conf` (`fs.inotify.max_user_instances = 8192`, `fs.inotify.max_user_watches = 1048576`, `vm.swappiness = 10`); `LimitNOFILE=524288` in `t3code.service` drop-in; `MemoryLow=1G` on `user.slice`, `user-1000.slice`, `user@1000.service`; install Vite+ (`VP_HOME="$HOME/.vite-plus"`), Claude Code and Antigravity CLI; put `$HOME/.local/bin:$HOME/.vite-plus/bin` first on `PATH`; set `minimumReleaseAgeExclude: ["@deslop/*"]` in `~/.config/pnpm/config.yaml`.
6. **T3.** `vp install -g t3@nightly`, `t3 service install`, `t3 connect link --headless`, `t3 connect publish`, `t3 browser setup`, `sudo hostnamectl set-hostname worker`.
7. **Accounts.** Sign in to `gh`, `glab --hostname git.datapizza.tech`, `claude`, `codex --device-auth`, `agy acp --login` and AWS ([Dual](dual.md)). Run `gh auth setup-git`; clone repos; `t3 project add`; run [Agent links](maintenance.md#agent-links); configure [Keyring and MCP](#keyring-and-mcp); add an `ed25519` key to the Mac’s `authorized_keys`.
8. **SSH keys only** (after verifying key login): `/etc/ssh/sshd_config.d/10-keys-only.conf` (`UsePAM yes`, `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin no`, `X11Forwarding no`), `sudo sshd -t && sudo systemctl reload ssh`.

### Keyring and MCP

Enable T3’s MCP gateway. Register each `https://<host>/mcp` once with `t3_mcp_server_update`: `deploy`, `gateway`, `scope`, `stash`, `trips` at `<name>.mp281x.xyz` (tailnet), `dualos` at `app.dualos.ai` and `mobbin` at `api.mobbin.com`. No harness registrations.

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
