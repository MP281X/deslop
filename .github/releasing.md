# Releasing

Actions use their major tag, such as `actions/checkout@v7`, never a commit; `setup-vp` names its latest release, since its `v1` tag stopped at 1.15.

- **npm.** `matteo_paludgnach` approves a first publish's URL.
- **Apple.** Release cloud-signs via the App Store Connect team API key (`ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8`; needs the Admin role — if Apple denies signing access, the user checks the role and replaces the secrets). No registered device, local distribution certificate or Apple sign-in.

## Pull requests

Push restacked branches together so the stack tip includes every lower head; lower layers run `vp check` while standalone PRs and stack tips integrate `main` and run every check, build and test in parallel. Shared changes also exercise both generators; a standalone change to Markdown and agent files alone runs `vp run check` and the agent text suite. If a stack splits or loses its tip, rerun the whole run (`gh run rerun <run>`) of each new tip before merging; rerunning the `Verify` job alone repeats none of its parts.

`Verify` is the required check and passes only when every part did. It then records that exact content for 14 days, so `main` publishes without a second pass when nothing else landed in between; any other content is checked in full.

PR edits never start Verify. After changing the base branch, push a commit or reopen the PR to verify the new merge result before merging.

## A new app

1. Only for an app with an iPhone part: before the first upload, group ID registrations, capability changes, app and group creation and access grants for [approval](../agents/preferences.md#permissions). Use the T3 Code browser. Match the app and extension IDs to their entitlements. At [App Store Connect](https://appstoreconnect.apple.com/apps), **+**, **New App**: iOS, a free name, English (U.S.), bundle `xyz.mp281x.<name>`, SKU `<name>`, full access. In its TestFlight tab, add an internal group with access to all builds and the other apps' testers.
2. First npm publish, from `apps/<name>`, packed as Release does:

```bash
PACK=$(mktemp -d)
(
  set -e
  cp package.json "$PACK/manifest.json"
  trap 'cp "$PACK/manifest.json" package.json' EXIT
  vp run build
  npm pkg delete dependencies devDependencies scripts main
  vp pm pack --pack-destination "$PACK"
)
vpx --package "$PACK"/deslop-<name>-0.1.0.tgz <name> --help
```

3. Publish and trust print npmjs.com approval URLs that last about five minutes: run each in the background and show its URL. Merge within two days, or the trust record expires unused; then `npm trust list @deslop/<name>` shows its id, `npm trust revoke @deslop/<name> --id=<id>` removes it, and trust runs again.

```bash
npm whoami || script -qefc 'npm login --auth-type=web' /dev/null
script -qefc "npm publish $PACK/deslop-<name>-0.1.0.tgz --auth-type=web" /dev/null
script -qefc 'npm trust github @deslop/<name> --file deploy.yaml --repo MP281X/deslop --allow-publish --yes' /dev/null
```

A publishable tool uses `tools/lint`’s publish fields and `pack.deps`, starts at `0.1.0`, joins `tools/lint` in `publish` in [`release-steps.ts`](../tools/build/src/release-steps.ts), and packs with `vp -C tools/<name> pm pack` for its first publish. Generated libraries are bundled into their consumers, not published.

## Follow a release

A merge to `main` publishes the changed npm packages and uploads nothing to Apple, which caps uploads per day. iPhone apps upload in three ways, always only those changed since their last upload and without publishing npm packages:

- **Daily.** Every morning at 04:23 UTC, from `main`.
- **On request.** `gh workflow run deploy.yaml`, from `main`.
- **Before merging.** Push a `testflight/<name>` branch; the next daily run puts `main`'s build back.

- **By hand.** `gh workflow run deploy.yaml -f servers=true` releases the npm packages from `main` without a merge.
- **Reruns.** A rerun keeps its run's number, so it skips npm or TestFlight once a later run has shipped there; its summary says which.
- **Apple.** Up to five Macs archive and upload changed apps in parallel; each Mac's summary lists its apps as uploaded, skipped or failed at a stage, and one app's failure leaves the others to ship. Each upload gets a `<app>-testflight-<fingerprint>` receipt kept for 85 days, so an unchanged app uploads again just before its build expires at 90. Apple refuses a build number twice, so a run that ended after upload without its receipt can't be retried; the next daily run uploads that fingerprint again. Uploaded is not processed: check the app's TestFlight tab.
- **Locks.** A newer push cancels the pull request's or npm release's older run, and a merge never cancels a daily or requested upload; TestFlight queues under one lock through its receipt jobs and rechecks receipts on each Mac before archiving.
- **npm.** Each package listed with a version in the Publish summary answers it to `npm view @deslop/<name> version`; the public registry can take several minutes to serve a new version.
- **Production.** Each app's update timer installed the release once `/api/runtime` answers 200 with the new version.
- **Follow-up.** Once authorized, finish what the release needs: Apple Developer identifiers and capabilities and App Store Connect TestFlight groups in the T3 Code browser, and T3 MCP registration ([Keyring and MCP](../agents/skills/worker/references/setup.md#keyring-and-mcp)) for a new or moved MCP server.
- **Audit.** List Apple Developer capabilities, profiles, identifiers and App Groups that no entitlement under `apps/` uses. Check installed builds and active TestFlight builds before proposing a removal group for [approval](../agents/preferences.md#permissions).

Public TestFlight and App Store release are separate outward actions.

## Simulator builds

For screens, run `.github/simulator.sh <app>` from the worktree; it reuses the Mac's cached base (or downloads a matching one), swaps in the worktree's JS and assets (including uncommitted edits) on `SIMULATOR_MAC` and prints the `.app` path to install with device tools. Pushes never build Simulator bases. If a base is missing, dispatch one from a pushed branch with the native changes, then rerun the script once it finishes (bases expire after 15 days):

```bash
gh workflow run simulator.yaml --ref "$(git branch --show-current)" -f apps=stash,trips
```

The default scratch copy uses `xyz.mp281x.scratch.*` ids without entitlements:

- **`--quick`** compiles with Hermes `-Og` instead of Release's `-O`.
- **`--release`** re-signs with the app's own ids and entitlements, as `<app>dev.app`, like a full CI build.
- **`--origin <url>`** points the bundle and `DeslopServer` at a tailnet-only preview with a scratch data copy (admits the simulator as the local developer without sign-in). Afterwards, stop the preview and remove its exposure.

A share needs the app and its extension in one app group, which no scratch copy above has. Build it whole on the Mac, in one shell so every step knows the server:

1. `export EXPO_PUBLIC_APP_URL=http://127.0.0.1:<port>`: a scratch server without `--domain`, which lets everyone in and never asks Gateway, brought to the Mac with `ssh -R`. Stash takes plain HTTP from that address only.
2. Follow [iPhone builds](../packages/runtime/README.md#iphone-builds), but right after `prepare` turn the `com.apple.security.application-groups` entry, and nothing else, into `group.xyz.mp281x.scratch.<app>` in `ios/<App>/<App>.entitlements` and `ios/.targets/<App>Share/generated.entitlements`, and build with `xcodebuild … CODE_SIGN_IDENTITY=-`, not from Xcode's window.
3. In the built app, extensions first, turn `xyz.mp281x.` into `xyz.mp281x.scratch.` in each `CFBundleIdentifier` and re-sign with `codesign -f -s -`.
4. Install it. Share only once `xcrun simctl get_app_container <device> xyz.mp281x.scratch.<app> groups` names the scratch group, and both `DeslopServer` in the app's `Info.plist` and its `main.jsbundle` name your server.

## Native tools

To update Stash's FFmpeg, ffprobe or yt-dlp or Deploy's Caddy, take the upstream Linux x64 release, replace its license file (FFmpeg's names its version and build), then compress the binary with `zstd -19 --long=27` into `apps/stash/src/media/` or `apps/deploy/src/proxies/`, below GitHub's 100 MB file limit.
