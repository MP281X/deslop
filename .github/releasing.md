# Releasing

Actions use their major tag, such as `actions/cache@v6`, never a commit; `setup-vp` names its latest release, since its `v1` tag stopped at 1.15.

- **npm.** `matteo_paludgnach` approves a first publish's URL.
- **Apple.** Release archives the app and its extensions with ad hoc signatures, then uses the App Store Connect team API key in `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_KEY_P8` to have Xcode provision, [cloud sign](https://developer.apple.com/videos/play/wwdc2021/10204/) and upload them at export. The key needs the Admin role; if Apple denies signing access, the user checks the role and replaces the secrets if needed. No registered device, local distribution certificate or Apple sign-in.

## A new app

1. Both workflows discover apps under `apps/` automatically.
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
- **Apple.** One TestFlight job archives the changed apps in turn on one Mac and uploads each while the next archives. Its summary lists every app as uploaded, skipped or failed at a stage; one app's failure leaves the others to ship. The run holds a `<app>-testflight-<fingerprint>` receipt from its Receipt job for each upload. Apple refuses a build number twice, so a run that ended after the upload without its receipt can't be retried: the next release uploads that fingerprint again, as it does once a receipt expires. The repository keeps artifacts 15 days, so receipts and Simulator bases last 15 days, not the 80 and 90 the workflows ask for. Uploaded is not processed: check the app's TestFlight tab.
- **Locks.** Only Verify gives way to a newer push. TestFlight jobs queue on one lock and recheck each app's receipts on its turn, so an upload under way finishes and a later run skips what it shipped.
- **npm.** Each package that the Publish changed packages summary lists with a version answers it to `npm view @deslop/<name> version`; the public registry can take several minutes to serve a new version.
- **Production.** Each app's update timer installed the release: its `/api/runtime` answers 200 with the new version.
- **Follow-up.** Once authorized, finish in the T3 Code browser what the release needs: Apple Developer identifiers and capabilities, App Store Connect TestFlight groups, and Gateway connections for a new or moved MCP server.
- **Audit.** List Apple Developer capabilities, profiles, identifiers and App Groups that no entitlement under `apps/` uses. Check installed builds and active TestFlight builds before proposing a removal group for [approval](../agents/preferences.md#permissions).

Public TestFlight and App Store release are separate outward actions.

## Simulator builds

`simulator.yaml` builds only a stack's top commit, never on `main` or a `testflight/*` branch, which Release builds: it skips a commit that another branch builds on or a newer push replaced (`.github/iphone.sh`), and a queued build whose commit was replaced that way stops when its turn comes.

Linux runs `deslop-iphone`, the export Release keys TestFlight with, and splits each app's key:

- **Native.** The Expo fingerprint, the full build's shell functions, the generator and the `Release iphonesimulator arm64` recipe.
- **JavaScript.** The Metro bundle and every asset, as Xcode's bundle phase writes them.

Only a native change starts a GitHub Mac:

- **Built.** An artifact `<app>-simulator-<native>-<javascript>` that already exists.
- **Base.** An `<app>-simulator-base-<native>` marker from this repository's workflow on a push. The preview Mac swaps the commit's JavaScript into it with the [local loop](#local-loop); `--release` keeps the app's own ids and entitlements, as a CI build has them.
- **Full.** Anything else. One Mac builds every such app of the push in turn, and all branches share it: each app is rechecked on its turn, so a key another run built or turned into a base meanwhile is skipped, as is a commit a newer push replaced. A Linux job then publishes each app and, after it, its base.

A full build becomes a base only if the npm Hermes compiler reproduces Xcode's bytecode and Xcode's Metro files match the Linux key.

For a full build, from the commit's worktree, with nothing uncommitted under the app or `packages`, download it:

```bash
set -eo pipefail
(cd apps/stash && vp exec deslop-iphone)
artifact="stash-simulator-$(<apps/stash/.expo/iphone-native)-$(<apps/stash/.expo/iphone-javascript)"
run=$(gh api "repos/MP281X/deslop/actions/artifacts?name=$artifact" --jq '[.artifacts[] | select(.expired | not) | .workflow_run.id] | first // empty')
test -n "$run"
gh run download "$run" --name "$artifact" --dir /tmp/stash-sim
tar -xzf /tmp/stash-sim/simulator.tar.gz -C /tmp/stash-sim
```

The other iPhone apps build the same way. For a commit whose native key has a base, run `.github/simulator.sh stash --release` instead.

### Local loop

For a commit's JavaScript, or uncommitted JavaScript or asset edits, run `.github/simulator.sh <app>` from the worktree, on the worker or the Mac:

1. It exports the bundle and fetches the base for the app's native key once, checked against GitHub's digest.
2. It copies the bundle to the Mac over one multiplexed SSH connection, `SIMULATOR_MAC`.
3. It prints the path of an app on the Mac, re-signed as a scratch copy under `xyz.mp281x.scratch.*` ids without entitlements.

Options:

- **`--quick`** compiles with Hermes `-Og` instead of Release's `-O`.
- **`--release`** re-signs with the app's own ids and entitlements, as `<app>dev.app`, like a full CI build.
- **`--origin <url>`** points the bundle and `DeslopServer` at a tailnet-only preview with a scratch data copy. The preview admits the simulator as the local developer without sign-in. Afterwards, stop the preview and remove its exposure.

A native edit has no base: push the branch for a full build. Install and launch the printed app with the device tools.

## Native tools

To update Stash's FFmpeg, ffprobe or yt-dlp or Deploy's Caddy, take the upstream Linux x64 release, replace its license file (FFmpeg's names its version and build), then compress the binary with `zstd -19 --long=27` into `apps/stash/src/media/` or `apps/deploy/src/proxies/`, below GitHub's 100 MB file limit.
