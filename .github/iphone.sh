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

# One name for CI and local downloads. The lockfile pins the native modules.
simulator_artifact() {
  local hash
  hash=$(git rev-parse "HEAD:apps/$1/src" "HEAD:apps/$1/package.json" HEAD:packages HEAD:tools/build \
    HEAD:package.json HEAD:pnpm-lock.yaml HEAD:pnpm-workspace.yaml HEAD:vite.config.ts \
    HEAD:.github/workflows/simulator.yaml | git hash-object --stdin) || return 1
  echo "$1-simulator-$hash"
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
