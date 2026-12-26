# Releasing

Actions use major tags (e.g. `actions/checkout@v7`), never commits; `setup-vp` pins its latest release (`v1` stopped at 1.15).

- **npm.** `matteo_paludgnach` approves first-publish URLs.
- **Apple.** Cloud-signed via App Store Connect team API key (needs Admin role; if denied, user checks role and replaces secrets). No registered device, local distribution cert or Apple sign-in.

## Pull requests

Push restacked branches together so the stack tip has every lower head. If a stack splits or loses its tip, `gh run rerun <run>` on each new tip before merging. PR edits never trigger Verify: after changing base branch, push a commit or reopen the PR.

## A new app

1. iPhone apps: group ID registrations, capability changes, app/group creation and access grants for [approval](../../../preferences.md#commands). Use T3 browser; match app/extension IDs to entitlements. At [App Store Connect](https://appstoreconnect.apple.com/apps), **+**, **New App**: iOS, free name, English (U.S.), bundle `xyz.mp281x.<name>`, SKU `<name>`, full access. In TestFlight, add an internal group with all builds and existing testers.
2. First npm publish (remove `"private": true` in `apps/<name>/package.json` first). Publish and trust print npmjs.com URLs (~5 min TTL): run each in background and show the URL. Merge within 2 days or trust expires (`npm trust list` / `revoke`).

```bash
PACK=$(node tools/build/src/release.ts pack <name>)
vpx --package "$PACK" <name> --help
npm whoami || script -qefc 'npm login --auth-type=web' /dev/null
script -qefc "npm publish $PACK --auth-type=web" /dev/null
script -qefc 'npm trust github @deslop/<name> --file deploy.yaml --repo MP281X/deslop --allow-publish --yes' /dev/null
```

Publishable tools match `tools/lint`'s manifest and `vite.config.ts`, join `publish` in [`release-steps.ts`](../../../../tools/build/src/release-steps.ts), and pack via `vp -C tools/<name> pm pack`. Libraries bundle into consumers, not published.

## Follow a release

- **Apple:** if Apple accepted a build before recording failed, start a new `deploy.yaml` run (Apple rejects duplicate build numbers). Uploaded ≠ processed: check TestFlight.
- **npm:** registry may lag several minutes (`npm view @deslop/<name> version`).
- **Follow-up:** once authorized, finish [A new app](#a-new-app) step 1 and T3 MCP registration ([Keyring and MCP](../../server/references/setup.md#keyring-and-mcp)) for new/moved MCP servers.
- **Audit:** list Apple Developer capabilities, profiles, IDs and App Groups unused under `apps/`. Check installed and active TestFlight builds before proposing removal for [approval](../../../preferences.md#commands).

Public TestFlight and App Store releases are separate outward actions.

## Simulator builds

Run `.github/simulator.sh <app>` from the worktree (flags in its header). For a branch with native changes, push and dispatch `simulator.yaml` with `-f apps=…` (bases expire after 15 days). With `--origin <url>`, stop the preview and remove its exposure after.

Shares need app and extension in one app group (no scratch copy has it). Build whole on Mac in one shell:

1. `export EXPO_PUBLIC_APP_URL=http://127.0.0.1:<port>` against a scratch server without `--domain`, forwarded via `ssh -R` (Stash allows plain HTTP from `127.0.0.1` only).
2. Follow [iPhone builds](../../../../packages/runtime/README.md#iphone-builds); right after `prepare`, set `com.apple.security.application-groups` to `group.xyz.mp281x.scratch.<app>` in `ios/<App>/<App>.entitlements` and `ios/.targets/<App>Share/generated.entitlements`, then build with `xcodebuild … CODE_SIGN_IDENTITY=-` (not Xcode UI).
3. In the built app (extensions first), change `xyz.mp281x.` to `xyz.mp281x.scratch.` in each `CFBundleIdentifier` and re-sign with `codesign -f -s -`.
4. Install; share only once `xcrun simctl get_app_container <device> xyz.mp281x.scratch.<app> groups` shows the scratch group and both `Info.plist` `DeslopServer` and `main.jsbundle` name your server.

## Native tools

Update Stash FFmpeg/ffprobe/yt-dlp or Deploy Caddy from upstream Linux x64 release, replace license file (FFmpeg's names version/build), compress with `zstd -19 --long=27` into `apps/stash/src/media/` or `apps/deploy/src/proxies/`, under GitHub's 100 MB limit.
