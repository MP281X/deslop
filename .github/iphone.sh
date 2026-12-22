# Sourced by tools/build/src/mac-batch.ts and the Mac jobs' install and cache steps with bash -eo pipefail.

# From an app's folder: generate its Xcode project and install its pods, then name its workspace and scheme.
prepare_iphone() {
  local workspaces
  TIMEFORMAT='Expo prebuild: %3Rs'
  time vp exec deslop-iphone prepare
  pods_cache
  TIMEFORMAT='CocoaPods install: %3Rs'
  time (cd ios && CP_CACHE_DIR=$pods pod install)
  workspaces=(ios/*.xcworkspace)
  workspace=${workspaces[0]}
  scheme=$(basename "$workspace" .xcworkspace)
  # Xcode keys each compilation by its inputs' content and its compiler, with the app's folders mapped out of the key,
  # so every app and later run on this Xcode shares the store. A changed input misses.
  # The whole checkout is mapped too: replaying a Swift warning crashes Xcode when one batch mixes mapped and unmapped files, such as ios and src/modules.
  cache=(COMPILATION_CACHE_ENABLE_CACHING=YES "COMPILATION_CACHE_CAS_PATH=$RUNNER_TEMP/native-cache/cas" COMPILATION_CACHE_LIMIT_SIZE=4G
    CLANG_ENABLE_PREFIX_MAPPING=YES CLANG_ENABLE_PROJECT_PREFIX_MAPPING=YES SWIFT_ENABLE_PREFIX_MAPPING=YES SWIFT_ENABLE_PROJECT_PREFIX_MAPPING=YES
    "SWIFT_OTHER_PREFIX_MAPPINGS=$DESLOP_ROOT=/^repo" COMPILATION_CACHE_ENABLE_DIAGNOSTIC_REMARKS=YES)
  reuse_jsi_slice
}

# CocoaPods keeps the prebuilt React Native pods it downloads and cleans, about a minute on each Mac's first app, beside the store.
# Only this React Native version's are kept, so an upgrade replaces them instead of growing the cache.
pods_cache() {
  local version
  version=$(node -p 'require("react-native/package.json").version')
  pods=$RUNNER_TEMP/native-cache/pods/$version
  mkdir -p "$pods"
  find "$RUNNER_TEMP/native-cache/pods" -mindepth 1 -maxdepth 1 ! -name "$version" -exec rm -rf {} +
}

# ExpoModulesJSI builds its xcframework inside node_modules, shared by every app, and records the hash of its inputs, including the app's Pods folder.
# Each app keeps its own copy; build-xcframework.sh rebuilds it unless that hash still matches.
jsi_xcframework() {
  local path
  path=$(awk '/^EXTERNAL SOURCES:/ { sources = 1 } sources && /^  ExpoModulesJSI:$/ { getline; sub(/^ *:path: "?/, ""); sub(/"$/, ""); print; exit }' ios/Podfile.lock)
  [[ -n $path ]] || { echo "ios/Podfile.lock links no ExpoModulesJSI" >&2; return 1; }
  echo "ios/$path/Products/ExpoModulesJSI.xcframework"
}

reuse_jsi_slice() {
  local kept=$RUNNER_TEMP/native-cache/jsi/${PWD##*/} framework
  framework=$(jsi_xcframework)
  if [[ -d $kept ]]; then rsync -a --delete "$kept/" "$framework/"; fi
}

# After a successful build only.
keep_jsi_slice() {
  local kept=$RUNNER_TEMP/native-cache/jsi/${PWD##*/} framework
  framework=$(jsi_xcframework)
  mkdir -p "$kept"
  rsync -a --delete "$framework/" "$kept/"
}

# One cache per platform and Xcode build; another Xcode starts empty.
native_cache_name() {
  echo "native-cache-$1-$(xcodebuild -version | shasum -a 256 | cut -c1-16)"
}

# An artifact's zip of $2 bytes into $3 over eight connections. The artifact store paces each connection, some to a tenth of others,
# rather than the artifact, so five Macs fetching one cache at once each take seconds instead of minutes.
fetch_artifact() {
  local url chunk part start pids=() failed=0
  url=$(curl -sS --fail --connect-timeout 20 --max-time 60 -o /dev/null -w '%{redirect_url}' -H "Authorization: Bearer $GH_TOKEN" \
    "$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/actions/artifacts/$1/zip") || return 1
  [[ $url == https://* ]] || return 1
  chunk=$((($2 + 7) / 8))
  for part in 0 1 2 3 4 5 6 7; do
    start=$((part * chunk))
    ((start < $2)) || break
    # A connection below 1 MB/s for half a minute starts over.
    curl -sS --fail --retry 3 --connect-timeout 20 --speed-limit 1048576 --speed-time 30 \
      -r "$start-$((start + chunk - 1))" -o "$3.$part" "$url" &
    pids+=($!)
  done
  for part in "${pids[@]}"; do wait "$part" || failed=1; done
  if ((failed == 0)); then cat "$3".[0-7] > "$3" || failed=1; fi
  rm -f "$3".[0-7]
  return $failed
}

# Before a batch: the newest cache this repository's own runs left for the platform, Simulator bases for the Simulator and releases for devices.
# Without one, or when it fails its digest, the batch compiles everything. It extracts beside the store and replaces it only once whole.
restore_native_cache() {
  local repo=$GITHUB_REPOSITORY name run id size digest source workflow zip=$RUNNER_TEMP/native-cache.zip staging=$RUNNER_TEMP/native-cache.staging
  name=$(native_cache_name "$1")
  case $1 in
    iphonesimulator) workflow=.github/workflows/simulator.yaml ;;
    iphoneos) workflow=.github/workflows/deploy.yaml ;;
    *) echo "Unknown platform $1" >&2; return 1 ;;
  esac
  mkdir -p "$RUNNER_TEMP/native-cache"
  while read -r run id size digest; do
    [[ $run =~ ^[0-9]+$ && $id =~ ^[0-9]+$ && $size =~ ^[1-9][0-9]*$ && $digest =~ ^sha256:[0-9a-f]{64}$ ]] || continue
    source=$(gh api "repos/$repo/actions/runs/$run" --jq '"\(.path) \(.repository.full_name) \(.head_repository.full_name)"') || continue
    [[ $source == "$workflow $repo $repo" ]] || continue
    SECONDS=0
    rm -rf "$staging"
    mkdir -p "$staging"
    # zstd -f passes a store packed without compression through unchanged.
    if fetch_artifact "$id" "$size" "$zip" &&
      [[ sha256:$(shasum -a 256 < "$zip" | cut -c1-64) == "$digest" ]] &&
      unzip -p "$zip" | zstd -dcfq | tar -xf - -C "$staging"; then
      rm -rf "$RUNNER_TEMP/native-cache"
      mv "$staging" "$RUNNER_TEMP/native-cache"
      echo "Restore native cache: ${SECONDS}s"
      echo "- Native cache from run $run" >> "$GITHUB_STEP_SUMMARY"
    else
      echo "::warning::Native cache $id could not be restored; compiling without it"
      rm -rf "$staging"
    fi
    break
  done < <(gh api "repos/$repo/actions/artifacts?name=$name&per_page=20" |
    jq -r '[.artifacts[] | select(.expired == false)] | sort_by(.created_at) | reverse[] | [.workflow_run.id, .id, .size_in_bytes, .digest] | @tsv')
  rm -f "$zip"
  # Packing compares against this to skip a store the batch never wrote to.
  touch "$RUNNER_TEMP/native-cache.restored"
}

# The dependency install runs while the native cache for $1 downloads and unpacks beside it.
# A failed restore only costs the batch its cache.
# The restore has its own deadline: past it, the restore and every download it started stop, and the batch compiles without the cache.
install_and_restore() {
  local restore started=$SECONDS
  restore_native_cache "$1" &
  restore=$!
  vp install
  while kill -0 "$restore" 2>/dev/null && ((SECONDS - started < 480)); do sleep 2; done
  if kill -0 "$restore" 2>/dev/null; then
    stop_tree "$restore"
    wait "$restore" 2>/dev/null || true
    rm -rf "$RUNNER_TEMP/native-cache.staging" "$RUNNER_TEMP/native-cache.zip"*
    mkdir -p "$RUNNER_TEMP/native-cache"
    touch "$RUNNER_TEMP/native-cache.restored"
    echo "::warning::The native cache took over 8 minutes to restore; compiling without it"
    return 0
  fi
  wait "$restore" || echo "::warning::The native cache was not restored; compiling without it"
}

# A process and everything it started, children first. macOS has no timeout or setsid.
stop_tree() {
  local child
  for child in $(pgrep -P "$1"); do stop_tree "$child"; done
  kill "$1" 2>/dev/null || true
}

# After a batch that ran to an end, even a failed one: compilations are stored by their inputs, and JSI slices only after a successful build.
pack_native_cache() {
  [[ -d $RUNNER_TEMP/native-cache ]] || return 0
  if [[ -f $RUNNER_TEMP/native-cache.restored && -z $(find "$RUNNER_TEMP/native-cache" -newer "$RUNNER_TEMP/native-cache.restored" -print -quit) ]]; then
    echo "Native cache unchanged; not saving another copy"
    return 0
  fi
  du -sh "$RUNNER_TEMP/native-cache"/*
  # zstd packs the store to a third in the time tar alone takes, so the upload and every Mac's download move a third.
  TIMEFORMAT='Pack native cache: %3Rs'
  time (tar -cf - -C "$RUNNER_TEMP/native-cache" . | zstd -q -T0 -3 -o "$RUNNER_TEMP/native-cache.tar.zst")
  ls -lh "$RUNNER_TEMP/native-cache.tar.zst"
  echo "name=$(native_cache_name "$1")" >> "$GITHUB_OUTPUT"
}

# After prepare_iphone: xcodebuild with the compile cache. A stored compilation that crashes Xcode does so on every read,
# so that crash alone builds once more, without the cache. A compile error fails at once.
xcodebuild_cached() {
  local log=$RUNNER_TEMP/xcodebuild.log status=0
  xcodebuild "$@" "${cache[@]}" 2>&1 | tee "$log" || status=$?
  if ((status != 0)) && grep -q 'The Xcode build system has crashed' "$log"; then
    echo "::warning::Xcode crashed building $scheme; building it again without the native cache"
    status=0
    xcodebuild "$@" COMPILATION_CACHE_ENABLE_CACHING=NO || status=$?
  fi
  return "$status"
}

# From an app's folder after prepare_iphone: the Simulator app as the Mac builds it in full. Its definition is part of each app's native key.
# Keep ad hoc signing for the embedded extensions and build only for the Apple silicon host.
build_simulator_app() {
  TIMEFORMAT='Xcode Simulator build: %3Rs'
  time xcodebuild_cached build -workspace "$workspace" -scheme "$scheme" -configuration Release -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$1" ARCHS=arm64 CODE_SIGN_IDENTITY=- "DEVELOPMENT_TEAM=$APPLE_TEAM_ID"
  products="$1/Build/Products/Release-iphonesimulator"
}

# From an app's folder: the Release archive TestFlight receives at $1. Ad hoc signing keeps the entitlements without a device profile.
archive_iphone() {
  prepare_iphone
  # Prebuild writes the config's version into Info.plist. The archive's version settings apply to the app and its extensions alike.
  plutil -replace CFBundleShortVersionString -string '$(MARKETING_VERSION)' ios/*/Info.plist
  plutil -replace CFBundleVersion -string '$(CURRENT_PROJECT_VERSION)' ios/*/Info.plist
  TIMEFORMAT='Xcode archive: %3Rs'
  time xcodebuild_cached archive -workspace "$workspace" -scheme "$scheme" -configuration Release -destination 'generic/platform=iOS' \
    -archivePath "$1" "DEVELOPMENT_TEAM=$APPLE_TEAM_ID" CODE_SIGN_IDENTITY=- AD_HOC_CODE_SIGNING_ALLOWED=YES \
    "MARKETING_VERSION=0.1.$RELEASE_NUMBER" "CURRENT_PROJECT_VERSION=$RELEASE_NUMBER"
  keep_jsi_slice
}

# Export applies the App Store signature: Xcode provisions, cloud signs and uploads the archive at $1 with the team key at ASC_KEY_PATH.
export_iphone() {
  local archive=$1 out=$2
  mkdir -p "$out"
  cat > "$out/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "https://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
PLIST
  TIMEFORMAT='Xcode sign and upload: %3Rs'
  if ! time xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$out/export.plist" -exportPath "$out" \
    -allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_PATH" -authenticationKeyID "$ASC_KEY_ID" \
    -authenticationKeyIssuerID "$ASC_ISSUER_ID" 2>&1 | tee "$out/xcodebuild.log"; then
    if grep -Eiq '(^|[^[:alnum:]])403([^[:alnum:]]|$)|cloud signing permission|access to cloud-managed distribution certificates' "$out/xcodebuild.log"; then
      echo "::error::Apple denied signing access. The App Store Connect team API key (ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8) must have the Admin role for cloud signing."
    fi
    return 1
  fi
}
