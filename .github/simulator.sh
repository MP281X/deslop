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

# The artifact name indexes the finished bases. A short prefix locates a batch. Extraction requires the full key.
index_simulator_bases() {
  local file key name=simulator-bases-$GITHUB_RUN_ATTEMPT
  for file in "$RUNNER_TEMP"/builds/*.tar.gz; do
    [[ -f $file ]] || return 0
    key=${file##*/}
    name="$name-${key:0:20}"
  done
  echo "name=$name" >> "$GITHUB_OUTPUT"
}

# A batch may have failed siblings. Only accept completed artifacts of this repository's manual Simulator workflow.
find_base() {
  local native=$1 repo=$2 matches run id digest source
  base_id=
  matches=$(gh api --paginate "repos/$repo/actions/artifacts?per_page=100" |
    jq -sr --arg key "${native:0:20}" '
      [.[].artifacts[] | select(.expired == false and (.name | startswith("simulator-bases-") and (split("-") | index($key))))]
      | sort_by(.created_at) | reverse[] | [.workflow_run.id, .id, .digest] | @tsv')
  while read -r run id digest; do
    [[ $run =~ ^[0-9]+$ && $id =~ ^[0-9]+$ && $digest =~ ^sha256:[0-9a-f]{64}$ ]] || continue
    source=$(gh api "repos/$repo/actions/runs/$run" --jq '"\(.path) \(.event) \(.repository.full_name) \(.head_repository.full_name)"')
    if [[ $source == "$SIMULATOR_WORKFLOW workflow_dispatch $repo $repo" ]]; then
      base_id=$id
      base_digest=$digest
      return
    fi
  done <<< "$matches"
}

# Linux exports Metro only for missing bases, to compare against Xcode before offering a base.
plan_simulator_builds() {
  local app apps native javascript builds
  [[ $APPS =~ ^[a-z][a-z0-9-]*(,[a-z][a-z0-9-]*)*$ ]] || { echo 'Expected comma-separated app names' >&2; return 1; }
  apps=$(tr ',' '\n' <<< "$APPS" | sort -u)
  for app in $apps; do
    [[ -f apps/$app/package.json && -d apps/$app/src/iphone ]] || { echo "Unknown app $app" >&2; return 1; }
  done
  for app in $apps; do
    native=$(cd "apps/$app" && vp exec deslop-iphone native | tail -n 1)
    [[ $native =~ ^[0-9a-f]{64}$ ]] || { echo "Invalid $app native key" >&2; return 1; }
    find_base "$native" "$GITHUB_REPOSITORY"
    if [[ -n $base_id ]]; then
      echo "- $app already has a base" >> "$GITHUB_STEP_SUMMARY"
      continue
    fi
    (cd "apps/$app" && vp exec deslop-iphone embed) >&2
    javascript=$(embed_key "apps/$app/.expo/embed")
    jq -cn --arg app "$app" --arg native "$native" --arg javascript "$javascript" \
      '{$app, $native, $javascript}'
  done > "$RUNNER_TEMP/simulator-builds.jsonl"
  builds=$(jq -sc . "$RUNNER_TEMP/simulator-builds.jsonl")
  { echo "builds=$builds"; echo "minutes=$((15 + 30 * $(jq length <<< "$builds")))"; } >> "$GITHUB_OUTPUT"
}

# Recheck each app on the Mac after any earlier batch has finished.
simulator_skip_reason() {
  find_base "$1" "$GITHUB_REPOSITORY"
  if [[ -n $base_id ]]; then echo 'gained a base from another run'; fi
}

# On the CI Mac, stage only verified, complete bases. A failed app leaves its siblings available.
stage_simulator_app() {
  local app=$1 native=$2 javascript=$3 staged=$4 apps work
  prepare_iphone
  build_simulator_app "$RUNNER_TEMP/derived-$app"
  keep_jsi_slice
  apps=("$products"/*.app)
  [[ ${#apps[@]} == 1 && -d ${apps[0]} ]] || { echo "Expected one Simulator app" >&2; return 1; }
  work=$(mktemp -d)
  package_base "${apps[0]}" "$native" "$javascript" "$work"
  mkdir -p "$work/app" "$staged"
  mv "${apps[0]}" "$work/app/${app}dev.app"
  TIMEFORMAT='Pack Simulator base: %3Rs'
  time tar -czf "$work/base.tar.gz" -C "$work" app meta
  mv "$work/base.tar.gz" "$staged/$native.tar.gz"
  rm -rf "$RUNNER_TEMP/derived-$app" "$work"
}

# From an app's folder after build_simulator_app: offer the build as a base only once a swap reproduces it,
# with the npm Hermes compiler giving the same bytecode and Metro's files matching the Linux key.
# shellcheck disable=SC2154 # build_simulator_app sets products.
package_base() {
  local app=$1 native=$2 javascript=$3 staged=$4 base=$4/meta hermesc executable
  hermesc=$(node -p "const path = require('node:path'); path.join(path.dirname(require.resolve('hermes-compiler/package.json', \
{paths: [path.dirname(require.resolve('react-native/package.json', {paths: [process.cwd()]}))]})), 'hermesc', 'osx-bin', 'hermesc')")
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

# Verify GitHub's digest before unpacking the requested base and its matching Hermes compiler.
fetch_base() {
  local app=$1 native=$2 into=$3 repo zip
  repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
  find_base "$native" "$repo"
  if [[ -z $base_id ]]; then
    echo "No matching base. Request one for the pushed native inputs: gh workflow run simulator.yaml --ref <branch> -f apps=$app" >&2
    return 1
  fi
  mkdir -p "$into"
  zip=$into/batch.zip
  gh api "repos/$repo/actions/artifacts/$base_id/zip" > "$zip"
  if [[ sha256:$(sha256 < "$zip") != "$base_digest" ]]; then
    rm -f "$zip"
    echo "Artifact $base_id does not match its digest" >&2
    return 1
  fi
  unzip -p "$zip" "$native.tar.gz" | tar -xzf - -C "$into"
  rm -f "$zip"
  [[ $(< "$into/meta/native") == "$native" && -s $into/meta/hermesc && -s $into/app/${app}dev.app/main.jsbundle ]] ||
    { echo "Invalid base for $app" >&2; return 1; }
}

# What is packed must name the server it was asked for: a build of the same app running beside this one writes the same folder, with production's.
packs_origin() {
  [[ -z $2 ]] || grep -qF -- "\"$2\"" "$1/main.jsbundle" ||
    { echo "The packed JavaScript does not name $2: another build of this app ran at the same time. Run this again alone." >&2; return 1; }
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
  native=$(vp exec deslop-iphone native | tail -n 1)
  valid_simulator_args "$app" "$native" "$optimize" "$origin"
  if [[ -n $origin ]]; then export EXPO_PUBLIC_APP_URL=$origin; fi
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
    vp exec deslop-iphone embed
    ditto "$embed" "$scratch/embed"
    packs_origin "$scratch/embed" "$origin" || { rm -rf "$scratch"; return 1; }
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
  vp exec deslop-iphone embed
  work=$(mktemp -d)
  cp -R "$embed/." "$work"
  if ! packs_origin "$work" "$origin"; then
    rm -rf "$work"
    ssh "${control[@]}" "$SIMULATOR_MAC" "rm -rf $scratch"
    return 1
  fi
  tar -C "$work" -czf - . | ssh "${control[@]}" "$SIMULATOR_MAC" "mkdir $scratch/embed && tar -C $scratch/embed -xzf -"
  rm -rf "$work"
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
