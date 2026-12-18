# Releasing

Actions use their major tag, such as `actions/checkout@v7`, never a commit; `setup-vp` names its latest release, since its `v1` tag stopped at 1.15.

- **npm.** `matteo_paludgnach` approves a first publish's URL.
- **Apple.** Release archives the app and its extensions with ad hoc signatures, then uses the App Store Connect team API key in `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_KEY_P8` to have Xcode provision, [cloud sign](https://developer.apple.com/videos/play/wwdc2021/10204/) and upload them at export. The key needs the Admin role; if Apple denies signing access, the user checks the role and replaces the secrets if needed. No registered device, local distribution certificate or Apple sign-in.

## Pull requests

Verify runs `vp check` on lower branches of a registered GitHub stack. Push restacked branches together so the tip includes every lower head. Standalone PRs and stack tips integrate current main, run `vp run check`, build and run `vp test`. Shared tooling and package changes also build the generated projects. If the stack splits or loses its tip, rerun Verify on each new tip before merging.

## A new app

1. Release discovers apps under `apps/`. Request Simulator bases by app name.
2. Before the first upload, group ID registrations, capability changes, app and group creation and access grants for [approval](../agents/preferences.md#permissions). Use the T3 Code browser. Match the app and extension IDs to their entitlements. At [App Store Connect](https://appstoreconnect.apple.com/apps), **+**, **New App**: iOS, a free name, English (U.S.), bundle `xyz.mp281x.<name>`, SKU `<name>`, full access. In its TestFlight tab, add an internal group with access to all builds and the other apps' testers.
3. First npm publish, from `apps/<name>`, packed as Release does:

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

4. Publish and trust print npmjs.com approval URLs that last about five minutes: run each in the background and show its URL. Merge within two days, or the trust record expires unused; then `npm trust list @deslop/<name>` shows its id, `npm trust revoke @deslop/<name> --id=<id>` removes it, and trust runs again.

```bash
npm whoami || script -qefc 'npm login --auth-type=web' /dev/null
script -qefc "npm publish $PACK/deslop-<name>-0.1.0.tgz --auth-type=web" /dev/null
script -qefc 'npm trust github @deslop/<name> --file deploy.yaml --repo MP281X/deslop --allow-publish --yes' /dev/null
```

A publishable tool uses `tools/lint`' publish fields and `pack.deps`, starts at `0.1.0`, joins `publish`'s folder list in [`release-steps.ts`](../tools/build/src/release-steps.ts), and packs with `vp -C tools/<name> pm pack` for its first publish. Generated libraries are bundled into their consumers, not published.

## Follow a release

Push a `testflight/<name>` branch to verify and upload changed iPhone builds before merging, without publishing npm packages.

- **Reruns.** A rerun keeps its run's number, so it skips npm or TestFlight once a later run has shipped there; its summary says which.
- **Apple.** The changed apps are shared round-robin across up to five Macs, the account's standard macOS runners; each archives its apps in turn and uploads each while the next archives. Only the first Mac saves its native compile cache for the next release. Each Mac's summary lists its apps as uploaded, skipped or failed at a stage; one app's failure leaves the others to ship. The run holds a `<app>-testflight-<fingerprint>` receipt from its Receipt job for each upload. Apple refuses a build number twice, so a run that ended after the upload without its receipt can't be retried: the next release uploads that fingerprint again, as it does once a receipt expires. The repository keeps receipts and Simulator bases for 15 days. Uploaded is not processed: check the app's TestFlight tab.
- **Locks.** Only Verify gives way to a newer push. The TestFlight workflow holds one lock through the last Linux receipt job. A queued release rechecks the receipts on each Mac before archiving its apps.
- **npm.** Each package that the Publish changed packages summary lists with a version answers it to `npm view @deslop/<name> version`; the public registry can take several minutes to serve a new version.
- **Production.** Each app's update timer installed the release: its `/api/runtime` answers 200 with the new version.
- **Follow-up.** Once authorized, finish in the T3 Code browser what the release needs: Apple Developer identifiers and capabilities, App Store Connect TestFlight groups, and Gateway connections for a new or moved MCP server.
- **Audit.** List Apple Developer capabilities, profiles, identifiers and App Groups that no entitlement under `apps/` uses. Check installed builds and active TestFlight builds before proposing a removal group for [approval](../agents/preferences.md#permissions).

Public TestFlight and App Store release are separate outward actions.

## Simulator builds

Run `.github/simulator.sh stash` from the worktree first. It reuses the Mac's cached base or downloads a matching one. Pushes never start Simulator builds.

If the base is missing, request the apps you need on a pushed branch containing the native changes. For example, to build two bases together, run

```bash
gh workflow run simulator.yaml --ref "$(git branch --show-current)" -f apps=stash,trips
```

Linux checks each requested app's native key from Expo's resolved config, modules, generated extension targets and the Simulator build commands. Only missing bases need a Metro export. One Mac rechecks them in turn, builds arm64 Release apps and verifies the Hermes compiler reproduces Xcode's bytecode and the Metro bundle and assets match Linux.

The run uploads one batch of verified bases, including completed apps if another fails. Its artifact name lists native key prefixes. Run the local loop again once the upload finishes. It checks the workflow, manual dispatch, repository and artifact digest, then extracts the requested app and compiler by full native key.

### Local loop

`.github/simulator.sh <app>` exports the worktree's JavaScript and assets, including uncommitted changes. On Linux it copies them over a multiplexed SSH connection to `SIMULATOR_MAC`. It swaps them into a copy of the base and prints the path on the Mac. Install and launch it with the device tools.

The default scratch copy uses `xyz.mp281x.scratch.*` ids without entitlements.

- **`--quick`** compiles with Hermes `-Og` instead of Release's `-O`.
- **`--release`** re-signs with the app's own ids and entitlements, as `<app>dev.app`, like a full CI build.
- **`--origin <url>`** points the bundle and `DeslopServer` at a tailnet-only preview with a scratch data copy. The preview admits the simulator as the local developer without sign-in. Afterwards, stop the preview and remove its exposure.

## Native tools

To update Stash's FFmpeg, ffprobe or yt-dlp or Deploy's Caddy, take the upstream Linux x64 release, replace its license file (FFmpeg's names its version and build), then compress the binary with `zstd -19 --long=27` into `apps/stash/src/media/` or `apps/deploy/src/proxies/`, below GitHub's 100 MB file limit.
