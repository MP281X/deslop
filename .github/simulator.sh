#!/usr/bin/env bash
# Simulator builds that keep a full build's native app and swap in a commit's JavaScript and assets.
# simulator.yaml and tools/build/src/mac-batch.ts source it with bash -eo pipefail. The Mac runs it with macOS's bash 3.2.
#
# Local loop, from a worktree on Linux or the Mac:  .github/simulator.sh <app> [--quick] [--origin <url> | --release]
# It prints the path of a re-signed app on the Mac: a scratch copy, or with --release the app's own ids and entitlements as a full build has them.
# Installing and launching it stay with the device tools.

SIMULATOR_WORKFLOW=.github/workflows/simulator.yaml
SIMULATOR_MAC=${SIMULATOR_MAC:-matteopaludgnach@macbook-pro}
# On the Mac, relative to the home folder.
SIMULATOR_CACHE=Library/Caches/deslop-simulator

sha256() {
  if command -v sha256sum > /dev/null; then sha256sum | cut -c1-64; else shasum -a 256 | cut -c1-64; fi
}

# The key of Metro's output in a folder, as tools/build/src/iphone.ts writes it: each file's hash and path, in byte order.
embed_key() {
  (
    cd "$1" && find . -type f | sed 's|^\./||' | LC_ALL=C sort | while IFS= read -r file; do
      printf '%s  %s\n' "$(sha256 < "$file")" "$file"
    done
  ) | sha256
}

# Hermes bytecode starts with an 8-byte magic number and a little-endian 32-bit version.
hbc_version() {
  [[ $(od -An -tx1 -N8 "$1" | tr -d ' \n') == c61fbc03c103191f ]] || return 1
  od -An -tu4 -j8 -N4 "$1" | tr -d ' \n'
}

simulator_executable() {
  echo "$1/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$1/Info.plist")"
}

# Only a full build of this repository's Simulator workflow on a push is a base. Its marker and its app come from the same run.
# Sets base_run, base_artifact, base_app_id and base_marker_id.
find_base() {
  local app=$1 native=$2 repo=$3 marker run
  marker=$(gh api "repos/$repo/actions/artifacts?name=$app-simulator-base-$native" \
    --jq '[.artifacts[] | select(.expired | not)] | sort_by(.created_at) | last // empty | "\(.id) \(.workflow_run.id)"')
  [[ -n $marker ]] || return 1
  read -r base_marker_id base_run <<< "$marker"
  run=$(gh api "repos/$repo/actions/runs/$base_run" --jq '"\(.path) \(.event) \(.repository.full_name) \(.head_repository.full_name)"')
  if [[ $run != "$SIMULATOR_WORKFLOW push $repo $repo" ]]; then
    echo "$app: run $base_run is not $repo's Simulator workflow on a push" >&2
    return 1
  fi
  read -r base_app_id base_artifact <<< "$(gh api "repos/$repo/actions/runs/$base_run/artifacts?per_page=100" |
    jq -r --arg prefix "$app-simulator-$native-" \
      '[.artifacts[] | select((.expired | not) and (.name | startswith($prefix)))] | first // empty | "\(.id) \(.name)"')"
  [[ -n $base_artifact ]]
}

# From the repository root after `vp run --filter "./apps/*" build:iphone`: each app the Mac must build in full.
# An app whose keys already have a build, or whose native key has a base, needs no Mac: the preview Mac swaps its JavaScript in.
plan_simulator_builds() {
  local apps app native javascript artifact held builds
  apps=$(git ls-tree -d --name-only HEAD:apps)
  [[ -n $apps ]] || return 1
  for app in $apps; do
    native=$(< "apps/$app/.expo/iphone-native")
    javascript=$(< "apps/$app/.expo/iphone-javascript")
    [[ $native =~ ^[0-9a-f]{64}$ && $javascript =~ ^[0-9a-f]{64}$ ]] || { echo "Invalid $app Simulator keys" >&2; return 1; }
    artifact="$app-simulator-$native-$javascript"
    held=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$artifact" --jq '[.artifacts[] | select(.expired | not)] | length')
    [[ $held =~ ^[0-9]+$ ]] || return 1
    if [[ $held != 0 ]]; then
      echo "- $app already built" >> "$GITHUB_STEP_SUMMARY"
    elif find_base "$app" "$native" "$GITHUB_REPOSITORY"; then
      echo "- $app has a base: \`.github/simulator.sh $app --release\` swaps it on the preview Mac" >> "$GITHUB_STEP_SUMMARY"
    else
      jq -cn --arg app "$app" --arg artifact "$artifact" --arg native "$native" --arg javascript "$javascript" \
        '{$app, $artifact, $native, $javascript}'
    fi
  done > "$RUNNER_TEMP/simulator-builds.jsonl"
  builds=$(jq -sc . "$RUNNER_TEMP/simulator-builds.jsonl")
  # Expressions cannot count, so the batch's time limit comes from here: each build may take 30 minutes.
  { echo "builds=$builds"; echo "minutes=$((15 + 30 * $(jq length <<< "$builds")))"; } >> "$GITHUB_OUTPUT"
}

# On the CI Mac, before each app's turn: why a planned full build is no longer needed, or nothing.
# A newer push or a layer above replaced the commit, another run built the same keys, or a full build of the native key became a base.
simulator_skip_reason() {
  local app=$1 native=$2 javascript=$3 held
  git fetch --quiet --prune origin
  stack_top
  if [[ $top != true ]]; then echo 'was replaced by a newer push or a layer above'; return; fi
  held=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$app-simulator-$native-$javascript" --jq '[.artifacts[] | select(.expired | not)] | length')
  [[ $held =~ ^[0-9]+$ ]] || return 1
  if [[ $held != 0 ]]; then echo 'was built by another run'; return; fi
  if find_base "$app" "$native" "$GITHUB_REPOSITORY" > /dev/null 2>&1; then
    echo "gained a base from another run: \`.github/simulator.sh $app --release\` swaps it on the preview Mac"
  fi
}

# From an app's folder on the CI Mac: a full build staged under $4 as its artifact, with its base once package_base reproduces it.
# The publishing job uploads the app before the base, so a base's marker never outlives or precedes its app.
stage_simulator_app() {
  local app=$1 native=$2 javascript=$3 staged=$4 apps artifact
  artifact="$staged/$app-simulator-$native-$javascript"
  prepare_iphone
  build_simulator_app "$RUNNER_TEMP/derived-$app"
  apps=("$products"/*.app)
  if ! package_base "${apps[0]}" "$native" "$javascript" "$staged/$app-simulator-base-$native"; then
    rm -rf "$staged/$app-simulator-base-$native"
    echo "- $app is not offered as a base for JavaScript-only builds" >> "$GITHUB_STEP_SUMMARY"
  fi
  mkdir -p "$artifact"
  rm -rf "$RUNNER_TEMP/${app}dev.app"
  mv "${apps[0]}" "$RUNNER_TEMP/${app}dev.app"
  TIMEFORMAT='Pack Simulator app: %3Rs'
  time tar -czf "$RUNNER_TEMP/$app.tar.gz" -C "$RUNNER_TEMP" "${app}dev.app" || return 1
  mv "$RUNNER_TEMP/$app.tar.gz" "$artifact/simulator.tar.gz"
  rm -rf "$RUNNER_TEMP/derived-$app" "$RUNNER_TEMP/${app}dev.app"
}

# From an app's folder after build_simulator_app: offer the build as a base only once a swap reproduces it,
# with the npm Hermes compiler giving the same bytecode and Metro's files matching the Linux key.
# shellcheck disable=SC2154 # build_simulator_app sets products.
package_base() {
  local app=$1 native=$2 javascript=$3 base=$4 hermesc staged executable
  hermesc=$(node -p "const path = require('node:path'); path.join(path.dirname(require.resolve('hermes-compiler/package.json', \
{paths: [path.dirname(require.resolve('react-native/package.json', {paths: [process.cwd()]}))]})), 'hermesc', 'osx-bin', 'hermesc')")
  staged=$(mktemp -d)
  "$hermesc" -emit-binary -O -out "$staged/main.jsbundle" "$products/main.jsbundle"
  if ! cmp -s "$staged/main.jsbundle" "$app/main.jsbundle"; then
    echo "- The npm Hermes compiler's bytecode differs from Xcode's" >> "$GITHUB_STEP_SUMMARY"
    return 1
  fi
  mkdir "$staged/embed"
  cp "$products/main.jsbundle" "$staged/embed/main.jsbundle"
  if [[ -d $app/assets ]]; then cp -R "$app/assets" "$staged/embed/assets"; fi
  if [[ $(embed_key "$staged/embed") != "$javascript" ]]; then
    echo "- Xcode's Metro bundle or assets differ from the Linux export" >> "$GITHUB_STEP_SUMMARY"
    return 1
  fi
  executable=$(simulator_executable "$app")
  [[ $(lipo -archs "$executable") == arm64 ]] || { echo "- The app is not arm64 only" >> "$GITHUB_STEP_SUMMARY"; return 1; }
  mkdir -p "$base"
  cp "$hermesc" "$base/hermesc"
  echo "$native" > "$base/native"
  { xcodebuild -version; "$hermesc" -version; git rev-parse HEAD; } > "$base/build.txt"
}

# Copy a base app, compile the Metro bundle with the base's own Hermes compiler, replace main.jsbundle and assets, and re-sign.
# A release copy keeps its bundle ids and entitlements; a scratch copy takes xyz.mp281x.scratch.* ids, extensions first, without entitlements.
swap_simulator_app() {
  local base=$1 meta=$2 embed=$3 out=$4 optimize=$5 native=$6 scratch=$7 origin=$8 extra bundle id
  [[ $(< "$meta/native") == "$native" ]] || { echo "The base was built for another native key" >&2; return 1; }
  extra=$(cd "$embed" && find . -mindepth 1 -maxdepth 1 ! -name main.jsbundle ! -name assets)
  [[ -z $extra ]] || { echo "Metro wrote files the swap does not replace: $extra" >&2; return 1; }
  rm -rf "$out"
  ditto "$base" "$out"
  chmod +x "$meta/hermesc"
  "$meta/hermesc" -emit-binary "$optimize" -out "$out/main.jsbundle" "$embed/main.jsbundle"
  local version
  version=$(hbc_version "$base/main.jsbundle") || { echo "Invalid base bytecode" >&2; return 1; }
  if [[ $(hbc_version "$out/main.jsbundle") != "$version" ]]; then
    echo "The bytecode version differs from the base's" >&2
    return 1
  fi
  # Removing the whole folder drops assets the new bundle no longer references.
  rm -rf "$out/assets"
  if [[ -d $embed/assets ]]; then ditto "$embed/assets" "$out/assets"; fi
  [[ $(lipo -archs "$(simulator_executable "$out")") == arm64 ]] || { echo "The base app is not arm64 only" >&2; return 1; }
  if [[ $scratch != 1 ]]; then
    codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$out"
  else
    for bundle in "$out"/PlugIns/*.appex "$out"/Extensions/*.appex "$out"; do
      [[ -d $bundle ]] || continue
      id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$bundle/Info.plist")
      plutil -replace CFBundleIdentifier -string "${id/#xyz.mp281x./xyz.mp281x.scratch.}" "$bundle/Info.plist"
      if [[ -n $origin ]] && /usr/libexec/PlistBuddy -c 'Print :DeslopServer' "$bundle/Info.plist" > /dev/null 2>&1; then
        plutil -replace DeslopServer -string "$origin" "$bundle/Info.plist"
      fi
      codesign --force --sign - "$bundle"
    done
  fi
  codesign --verify --deep --strict "$out"
}

# A base's marker and app, checked against the digests GitHub recorded at upload.
download_artifact() {
  local repo=$1 id=$2 zip=$3 digest
  digest=$(gh api "repos/$repo/actions/artifacts/$id" --jq '.digest // empty')
  [[ $digest =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "Artifact $id has no digest" >&2; return 1; }
  gh api "repos/$repo/actions/artifacts/$id/zip" > "$zip"
  [[ sha256:$(sha256 < "$zip") == "$digest" ]] || { echo "Artifact $id does not match its digest" >&2; return 1; }
}

# A base in a folder: meta/ holds the marker, app/ the unpacked app.
fetch_base() {
  local app=$1 native=$2 into=$3 repo work
  repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
  if ! find_base "$app" "$native" "$repo"; then
    echo "No full Simulator build of $app has these native inputs. Push the branch for one." >&2
    return 1
  fi
  work=$(mktemp -d)
  download_artifact "$repo" "$base_marker_id" "$work/meta.zip"
  download_artifact "$repo" "$base_app_id" "$work/app.zip"
  mkdir -p "$into/meta" "$into/app"
  unzip -q "$work/meta.zip" -d "$into/meta"
  unzip -q "$work/app.zip" -d "$work"
  tar -xzf "$work/simulator.tar.gz" -C "$into/app"
  rm -rf "$work"
}

# Every value that reaches the Mac's shell: an app folder name, a key, a Hermes level and an origin without a path.
valid_simulator_args() {
  if [[ $1 =~ ^[a-z][a-z0-9-]*$ && $2 =~ ^[0-9a-f]{64}$ && ($3 == -O || $3 == -Og) ]] &&
    [[ -z $4 || $4 =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?$ ]]; then
    return 0
  fi
  echo 'Invalid app, native key, optimization or origin' >&2
  return 1
}

# shellcheck disable=SC2029 # Values reaching the Mac pass valid_simulator_args, and the swap call quotes them.
simulator_loop() {
  local app=$1 optimize=-O origin='' scratch_ids=1 root native embed base work have result
  local control=(-o ControlMaster=auto -o "ControlPath=$HOME/.ssh/deslop-simulator-%C" -o ControlPersist=300)
  shift
  while (($#)); do
    case $1 in
      --quick) optimize=-Og ;;
      --origin) [[ $# -ge 2 ]] || { echo '--origin needs a URL' >&2; return 2; }; origin=$2; shift ;;
      --release) scratch_ids=0 ;;
      *) echo "Unknown option $1" >&2; return 2 ;;
    esac
    shift
  done
  # A release copy keeps the production server it was bundled for.
  [[ $scratch_ids == 1 || -z $origin ]] || { echo '--release takes no --origin' >&2; return 2; }
  root=$(git rev-parse --show-toplevel)
  valid_simulator_args "$app" "$(printf '%064d' 0)" "$optimize" "$origin"
  [[ -f $root/apps/$app/package.json && -d $root/apps/$app/src/iphone ]] || { echo "No iPhone app at apps/$app" >&2; return 1; }
  cd "$root/apps/$app"
  # The native key is the production configuration's; an origin reaches only the bundle and the scratch copy's DeslopServer.
  if [[ -n $origin ]]; then
    native=$(vp exec deslop-iphone native | tail -n 1)
    EXPO_PUBLIC_APP_URL=$origin vp exec deslop-iphone
  else
    vp exec deslop-iphone
    native=$(< .expo/iphone-native)
  fi
  valid_simulator_args "$app" "$native" "$optimize" "$origin"
  embed="$root/apps/$app/.expo/embed"
  base="$SIMULATOR_CACHE/$app-$native"
  result=$app-scratch.app
  [[ $scratch_ids == 1 ]] || result=${app}dev.app

  # Each invocation owns its upload, signing directory and result. Only the complete base is shared.
  local scratch
  if [[ $(uname) == Darwin ]]; then
    base=$HOME/$base
    mkdir -p "$HOME/$SIMULATOR_CACHE"
    scratch=$(mktemp -d "$HOME/$SIMULATOR_CACHE/$app.XXXXXXXX")
    if [[ ! -f $base/ready ]]; then
      fetch_base "$app" "$native" "$scratch/base"
      touch "$scratch/base/ready"
      test -f "$base/ready" || mv "$scratch/base" "$base"
    fi
    ditto "$embed" "$scratch/embed"
    simulator_remote_swap "$app" "$native" "$optimize" "$origin" "${scratch##*/}" "$scratch_ids"
    echo "$scratch/$result"
    return
  fi
  # One multiplexed connection; the base crosses once per native key and is marked ready only once complete.
  scratch=$(ssh "${control[@]}" "$SIMULATOR_MAC" "mkdir -p $SIMULATOR_CACHE && mktemp -d $SIMULATOR_CACHE/$app.XXXXXXXX")
  [[ $scratch =~ ^Library/Caches/deslop-simulator/[a-z0-9-]+[.][A-Za-z0-9]{8}$ ]] || return 1
  have=$(ssh "${control[@]}" "$SIMULATOR_MAC" "if test -f $base/ready; then echo ready; fi")
  if [[ $have != ready ]]; then
    work=$(mktemp -d)
    fetch_base "$app" "$native" "$work/base"
    tar -C "$work" -czf - base | ssh "${control[@]}" "$SIMULATOR_MAC" "tar -C $scratch -xzf -"
    rm -rf "$work"
    ssh "${control[@]}" "$SIMULATOR_MAC" "touch $scratch/base/ready && (test -f $base/ready || mv $scratch/base $base)"
  fi
  tar -C "$embed" -czf - . | ssh "${control[@]}" "$SIMULATOR_MAC" "mkdir $scratch/embed && tar -C $scratch/embed -xzf -"
  ssh "${control[@]}" "$SIMULATOR_MAC" "bash -s -- swap $(printf '%q ' "$app" "$native" "$optimize" "$origin" "${scratch##*/}" "$scratch_ids")" < "$root/.github/simulator.sh"
  echo "$SIMULATOR_MAC:$scratch/$result"
}

# On the Mac, from its home folder: the local loop's swap of the cached base and the copied Metro output.
simulator_remote_swap() {
  local app=$1 native=$2 optimize=$3 origin=$4 base apps scratch=$5 scratch_ids=$6 result
  [[ $scratch =~ ^[a-z0-9-]+[.][A-Za-z0-9]{8}$ && ($scratch_ids == 0 || $scratch_ids == 1) ]] || return 1
  result=$app-scratch.app
  [[ $scratch_ids == 1 ]] || result=${app}dev.app
  valid_simulator_args "$app" "$native" "$optimize" "$origin"
  cd "$HOME"
  base="$SIMULATOR_CACHE/$app-$native"
  [[ -f $base/ready ]] || { echo "The Mac has no complete base for $app" >&2; return 1; }
  apps=("$base"/app/*.app)
  [[ ${#apps[@]} == 1 && -d ${apps[0]} ]] || { echo "The base holds no single app" >&2; return 1; }
  swap_simulator_app "${apps[0]}" "$base/meta" "$SIMULATOR_CACHE/$scratch/embed" \
    "$SIMULATOR_CACHE/$scratch/$result" "$optimize" "$native" "$scratch_ids" "$origin"
}

# Sourcing defines the functions; arguments run the local loop, or its Mac half after `swap`.
if (($# > 0)); then
  set -eo pipefail
  if [[ $1 == swap ]]; then
    shift
    simulator_remote_swap "$@"
  else
    simulator_loop "$@"
  fi
fi
