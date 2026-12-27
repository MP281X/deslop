#!/usr/bin/env bash
# From the worker: .github/simulator.sh <app> [scratch server port]
# Install the printed .app once per native key. Launch it while this Metro is running.
SIMULATOR_WORKFLOW=.github/workflows/simulator.yaml
SIMULATOR_MAC=${SIMULATOR_MAC:-matteopaludgnach@macbook-pro}
# On the Mac, relative to the home folder.
SIMULATOR_CACHE=Library/Caches/deslop-simulator

find_client() {
  local native=$1 repo=$2 matches run id source
  client_id=
  matches=$(gh api "repos/$repo/actions/artifacts?name=simulator-client-$native&per_page=20" |
    jq -r '[.artifacts[] | select(.expired == false)] | sort_by(.created_at) | reverse[] | [.workflow_run.id, .id] | @tsv')
  while read -r run id; do
    [[ $run =~ ^[0-9]+$ && $id =~ ^[0-9]+$ ]] || continue
    source=$(gh api "repos/$repo/actions/runs/$run" --jq '"\(.path) \(.repository.full_name) \(.head_repository.full_name)"')
    if [[ $source == "$SIMULATOR_WORKFLOW $repo $repo" ]]; then
      client_id=$run
      return
    fi
  done <<< "$matches"
}

# Each client runs JavaScript from Metro, not from the artifact.
plan_simulator_builds() {
  local app apps native
  # A push names none: every iPhone app.
  apps=${APPS:-$(printf '%s\n' apps/*/src/iphone | cut -d/ -f2 | paste -sd, -)}
  [[ $apps =~ ^[a-z][a-z0-9-]*(,[a-z][a-z0-9-]*)*$ ]] || { echo 'Expected comma-separated app names' >&2; return 1; }
  apps=$(tr ',' '\n' <<< "$apps" | sort -u)
  for app in $apps; do
    [[ -f apps/$app/package.json && -d apps/$app/src/iphone ]] || { echo "Unknown app $app" >&2; return 1; }
  done
  for app in $apps; do
    native=$(cd "apps/$app" && vp exec deslop-iphone native | tail -n 1)
    [[ $native =~ ^[0-9a-f]{64}$ ]] || { echo "Invalid $app native key" >&2; return 1; }
    find_client "$native" "$GITHUB_REPOSITORY"
    if [[ -n $client_id ]]; then
      echo "- $app already has a client" >> "$GITHUB_STEP_SUMMARY"
      continue
    fi
    jq -cn --arg app "$app" --arg native "$native" '{$app, $native}'
  done > "$RUNNER_TEMP/simulator-builds.jsonl"
  echo "builds=$(jq -sc . "$RUNNER_TEMP/simulator-builds.jsonl")" >> "$GITHUB_OUTPUT"
}

# The same two loopback addresses on every launch. SSH over Tailscale keeps both services off the public network.
if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  set -euo pipefail
  app=${1:?Expected an app name}
  [[ $app =~ ^[a-z][a-z0-9-]*$ && -f apps/$app/app.config.ts ]]
  cd "apps/$app"
  port=$(jq -r '.config.port' package.json)
  server=$((20000 + port % 10000))
  metro=$((30000 + port % 10000))
  preview=${2:-$server}
  [[ $preview =~ ^2[0-9]{4}$ ]] || { echo 'Expected a scratch server port' >&2; exit 1; }
  export DESLOP_SIMULATOR=1 EXPO_PUBLIC_TRIPS_DEV=1
  native=$(vp exec deslop-iphone native | tail -n 1)
  [[ $native =~ ^[0-9a-f]{64}$ ]]
  client=$SIMULATOR_CACHE/$app-$native
  if ! ssh "$SIMULATOR_MAC" "test -d $client/client.app"; then
    find_client "$native" "$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
    if [[ -z $client_id ]]; then
      echo "No client for $native. Dispatch simulator.yaml on the pushed branch with apps=$app." >&2
      exit 1
    fi
    mkdir -p .expo
    gh run download "$client_id" -n "simulator-client-$native" -D ".expo/$native"
    ssh "$SIMULATOR_MAC" "mkdir -p $client && cd $client && tar -xzf - && mv *.app client.app" < ".expo/$native/client.tar.gz"
  fi
  echo "$SIMULATOR_MAC:$client/client.app"
  socket=$(mktemp -d)
  trap 'ssh -S "$socket/ssh" -O exit "$SIMULATOR_MAC" 2>/dev/null || true; rmdir "$socket"' EXIT
  ssh -M -S "$socket/ssh" -o ExitOnForwardFailure=yes -fN -R "$metro:127.0.0.1:$metro" -R "$server:127.0.0.1:$preview" "$SIMULATOR_MAC"
  export EXPO_PUBLIC_APP_URL=http://127.0.0.1:$server
  env -u CI EXPO_OFFLINE=1 EXPO_NO_TYPESCRIPT_SETUP=1 vp exec expo start --localhost --port "$metro"
fi
