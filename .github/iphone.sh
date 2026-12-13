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

# One name for CI and local downloads: the files a Simulator build reads, without tests and agent notes. The lockfile pins the native modules.
simulator_artifact() {
  local hash
  hash=$(git ls-tree -r HEAD -- "apps/$1/src" "apps/$1/package.json" packages tools/build package.json pnpm-lock.yaml \
    pnpm-workspace.yaml .github/iphone.sh .github/workflows/simulator.yaml \
    | grep -Ev '\.test\.ts$|/(AGENTS|README)\.md$' | git hash-object --stdin) || return 1
  echo "$1-simulator-$hash"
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

# A Simulator artifact holds the app. A TestFlight artifact is Apple's upload receipt.
missing_builds() {
  local apps app artifact fingerprint held
  apps=$(git ls-tree -d --name-only HEAD:apps)
  [[ -n $apps ]] || return 1
  for app in $apps; do
    if [[ $1 == simulator ]]; then
      artifact=$(simulator_artifact "$app")
    else
      fingerprint=$(<"apps/$app/.expo/iphone-fingerprint")
      [[ $fingerprint =~ ^[0-9a-f]{64}$ ]] || { echo "Invalid $app fingerprint" >&2; return 1; }
      artifact="$app-testflight-$fingerprint"
    fi
    held=$(gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?name=$artifact" --jq '[.artifacts[] | select(.expired | not)] | length')
    [[ $held =~ ^[0-9]+$ ]] || return 1
    if [[ $held == 0 ]]; then
      jq -cn --arg app "$app" --arg artifact "$artifact" '{$app, $artifact}'
    fi
  done | jq -rsc '"builds=\(.)"' >> "$GITHUB_OUTPUT"
}
