# Sourced by the two workflows with bash -eo pipefail.

# Branch ancestry is available before GitHub moves the stack's PR bases.
stack_top() {
  local head newest tips
  head=$(git rev-parse HEAD)
  newest=$(git rev-parse --verify "refs/remotes/origin/$GITHUB_REF_NAME")
  tips=$(git for-each-ref --contains HEAD --format='%(objectname)' refs/remotes/origin)
  top=true
  if [[ $newest != "$head" ]] || grep -qvx "$head" <<< "$tips"; then top=false; fi
}

# From an app's folder: generate its Xcode project and install its pods, then name its workspace and scheme.
prepare_iphone() {
  local workspaces
  TIMEFORMAT='Expo prebuild: %3Rs'
  time vp run iphone:prepare
  TIMEFORMAT='CocoaPods install: %3Rs'
  time (cd ios && pod install)
  workspaces=(ios/*.xcworkspace)
  workspace=${workspaces[0]}
  scheme=$(basename "$workspace" .xcworkspace)
}

# From an app's folder after prepare_iphone: the Simulator app as the Mac builds it in full. Its definition is part of each app's native key.
# Keep ad hoc signing for the embedded extensions and build only for the Apple silicon host.
build_simulator_app() {
  TIMEFORMAT='Xcode Simulator build: %3Rs'
  time xcodebuild -workspace "$workspace" -scheme "$scheme" -configuration Release -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$1" ARCHS=arm64 CODE_SIGN_IDENTITY=- "DEVELOPMENT_TEAM=$APPLE_TEAM_ID" build
  products="$1/Build/Products/Release-iphonesimulator"
}

# Apps without Apple's upload receipt, which is named by the app's fingerprint. Simulator builds are planned by .github/simulator.sh.
missing_builds() {
  local apps app artifact fingerprint held
  [[ $1 == testflight ]] || return 1
  apps=$(git ls-tree -d --name-only HEAD:apps)
  [[ -n $apps ]] || return 1
  for app in $apps; do
    fingerprint=$(<"apps/$app/.expo/iphone-fingerprint")
    [[ $fingerprint =~ ^[0-9a-f]{64}$ ]] || { echo "Invalid $app fingerprint" >&2; return 1; }
    artifact="$app-testflight-$fingerprint"
    held=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$artifact" --jq '[.artifacts[] | select(.expired | not)] | length')
    [[ $held =~ ^[0-9]+$ ]] || return 1
    if [[ $held == 0 ]]; then
      jq -cn --arg app "$app" --arg artifact "$artifact" '{$app, $artifact}'
    fi
  done | jq -rsc '"builds=\(.)"' >> "$GITHUB_OUTPUT"
}
