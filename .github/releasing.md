# Releasing

Actions use major tags (e.g. `actions/checkout@v7`), never commits; `setup-vp` pins its latest release (`v1` stopped at 1.15).

- **npm.** `matteo_paludgnach` approves first-publish URLs.
- **Apple.** Cloud-signed via App Store Connect team API key (`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`; needs Admin role — if denied, user checks role and replaces secrets). No registered device, local distribution cert or Apple sign-in.

## Pull requests

Push restacked branches together so the stack tip has every lower head. Lower layers run `vp check`; standalone PRs and stack tips merge `main` and run checks, builds and tests in parallel. Shared changes test both generators; changes to only agent settings and Markdown (not in an app's source or generator template) check format, places, text and manifests. If a stack splits or loses its tip, rerun the full run (`gh run rerun <run>`) on each new tip before merging (rerunning `Verify` alone reruns nothing).

`Verify` is required and passes only when all parts pass; it caches exact content for 14 days so `main` publishes without re-running if nothing landed in between.

PR edits never trigger Verify. After changing base branch, push a commit or reopen the PR to verify the new merge.

## A new app

1. iPhone apps only: before first upload, group ID registrations, capability changes, app/group creation and access grants for [approval](../agents/preferences.md#commands). Use T3 browser. Match app/extension IDs to entitlements. At [App Store Connect](https://appstoreconnect.apple.com/apps), **+**, **New App**: iOS, free name, English (U.S.), bundle `xyz.mp281x.<name>`, SKU `<name>`, full access. In TestFlight tab, add an internal group with access to all builds and existing testers.
2. First npm publish (packed like Release):

```bash
PACK=$(node tools/build/src/release.ts pack <name>)
vpx --package "$PACK" <name> --help
```

3. Publish and trust print npmjs.com URLs (~5 min TTL): run each in background and show URL. Merge within 2 days or trust expires; inspect with `npm trust list @deslop/<name>`, revoke with `npm trust revoke @deslop/<name> --id=<id>`, and re-run trust.

```bash
npm whoami || script -qefc 'npm login --auth-type=web' /dev/null
script -qefc "npm publish $PACK --auth-type=web" /dev/null
script -qefc 'npm trust github @deslop/<name> --file deploy.yaml --repo MP281X/deslop --allow-publish --yes' /dev/null
```

Publishable tools copy `tools/lint`'s publish fields and `pack.deps`, start at `0.1.0`, join `publish` in [`release-steps.ts`](../tools/build/src/release-steps.ts), and pack via `vp -C tools/<name> pm pack`. Generated libraries bundle into consumers, not published.

## Follow a release

Merging to `main` publishes changed npm packages and skips Apple (daily upload cap). Changed iPhone apps upload without npm in three ways:

- **Daily:** 04:23 UTC from `main`.
- **On request:** `gh workflow run deploy.yaml` from `main`.
- **Pre-merge:** push `testflight/<name>`; next daily restores `main`.

- **Manual npm:** `gh workflow run deploy.yaml -f servers=true` from `main`.
- **Reruns:** keep their run number, skipping npm or TestFlight if a later run already shipped (summary says which).
- **Apple:** up to 5 Macs archive/upload changed apps in parallel; summaries list uploaded/skipped/failed per stage, and one failure doesn't block others. Accepted uploads record a `testflight-<app>` GitHub deployment with build fingerprint (valid 85 days so unchanged apps re-upload before 90-day expiry). Apple rejects duplicate build numbers, so a run failing after upload without recording can't be retried; next daily re-uploads it. Uploaded ≠ processed: check TestFlight tab.
- **Locks:** newer pushes cancel older PR or npm runs; merges never cancel daily/requested uploads. TestFlight serializes under one lock, re-checking latest records before archiving.
- **npm:** published versions appear via `npm view @deslop/<name> version` (registry may lag several minutes).
- **Production:** update timer installed the release once `/api/runtime` returns 200 with the new version.
- **Follow-up:** once authorized, finish Apple Developer IDs/capabilities and App Store Connect TestFlight groups in T3 browser, and T3 MCP registration ([Keyring and MCP](../agents/skills/server/references/setup.md#keyring-and-mcp)) for new/moved MCP servers.
- **Audit:** list Apple Developer capabilities, profiles, IDs and App Groups unused by any entitlement under `apps/`. Check installed and active TestFlight builds before proposing removal for [approval](../agents/preferences.md#commands).

Public TestFlight and App Store releases are separate outward actions.

## Simulator builds

For screens, run `.github/simulator.sh <app>` from the worktree: reuses cached Mac base (or downloads matching), swaps worktree JS/assets (including uncommitted edits) on `SIMULATOR_MAC`, and prints `.app` path for device tools. Pushes never build bases. If missing, dispatch from a pushed branch with native changes, then rerun (bases expire after 15 days):

```bash
gh workflow run simulator.yaml --ref "$(git branch --show-current)" -f apps=stash,trips
```

Default scratch copy uses `xyz.mp281x.scratch.*` IDs without entitlements:

- `--quick`: Hermes `-Og` instead of Release `-O`.
- `--release`: re-sign with app's own IDs/entitlements as `<app>dev.app` (like CI).
- `--origin <url>`: point bundle and `DeslopServer` at a tailnet-only preview with scratch data (admits simulator as local dev without sign-in). Stop preview and remove exposure after.

Shares need app and extension in one app group (no scratch copy above has it). Build whole on Mac in one shell:

1. `export EXPO_PUBLIC_APP_URL=http://127.0.0.1:<port>`: scratch server without `--domain` (no Gateway auth), forwarded via `ssh -R`. Stash allows plain HTTP from that address only.
2. Follow [iPhone builds](../packages/runtime/README.md#iphone-builds); right after `prepare`, change only `com.apple.security.application-groups` to `group.xyz.mp281x.scratch.<app>` in `ios/<App>/<App>.entitlements` and `ios/.targets/<App>Share/generated.entitlements`, and build via `xcodebuild … CODE_SIGN_IDENTITY=-` (not Xcode UI).
3. In built app (extensions first), change `xyz.mp281x.` to `xyz.mp281x.scratch.` in each `CFBundleIdentifier` and re-sign with `codesign -f -s -`.
4. Install. Share only once `xcrun simctl get_app_container <device> xyz.mp281x.scratch.<app> groups` shows the scratch group and both `Info.plist` `DeslopServer` and `main.jsbundle` name your server.

## Native tools

Update Stash FFmpeg/ffprobe/yt-dlp or Deploy Caddy from upstream Linux x64 release, replace license file (FFmpeg's names version/build), compress with `zstd -19 --long=27` into `apps/stash/src/media/` or `apps/deploy/src/proxies/`, under GitHub's 100 MB limit.
