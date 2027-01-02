#!/bin/bash
# step.sh <clone> <name> <release>: build as the release job does, then run the real publish against the recorded GitHub.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); cd "$here/$1"
# The real Node, as its shim puts the real npm first; and no registry within reach of anything after the install.
offline() { PATH=$here/bin:$PATH npm_config_registry=http://127.0.0.1:9 "$@"; }
export STORE=$here/store.json PUBLISHED=$here/$2.published GITHUB_STEP_SUMMARY=$here/$2.summary GITHUB_OUTPUT=$here/$2.output RELEASE_NUMBER=$3 GITHUB_REPOSITORY=o/r GITHUB_SHA=$(git rev-parse HEAD)
: > "$PUBLISHED"; : > "$GITHUB_STEP_SUMMARY"; : > "$GITHUB_OUTPUT"
node=$REAL_NODE
start=$SECONDS
vp install --frozen-lockfile > "$here/$2.log" 2>&1
git clean -fdxq apps packages tools -e node_modules -e tsconfig.json -e app.config.ts
(cd apps/trips; offline vp exec deslop-iphone native > "$here/native.txt" 2>&1 || { cat "$here/native.txt"; exit 1; }) || exit 1
vp run build >> "$here/$2.log" 2>&1
built=$((SECONDS-start))
[[ $(offline "$node" -e 'console.log(require("child_process").execSync("command -v npm; command -v gh").toString())' | paste -sd' ') == "$here/bin/npm $here/bin/gh"* ]] || { echo 'recorders are not in use'; exit 1; }
offline "$node" tools/build/src/release.ts publish >> "$here/$2.log" 2>&1 || echo "   (release failed, as a red job)"
offline "$node" tools/build/src/release.ts testflight-missing >> "$here/$2.log" 2>&1
up=$(sed -n 's/^builds=//p' "$GITHUB_OUTPUT")
for row in $(jq -c '.[]' <<< "$up"); do
  : > "$GITHUB_OUTPUT"
  offline env APP=$(jq -r .app <<< "$row") DESLOP_RUNTIME_VERSION=$(jq -r .fingerprint <<< "$row") "$node" tools/build/src/release.ts testflight-check >> "$here/$2.log" 2>&1
  offline env DEPLOYMENT=$(sed -n 's/^deployment=//p' "$GITHUB_OUTPUT") "$node" tools/build/src/release.ts testflight-record >> "$here/$2.log" 2>&1
done
git checkout -q -- .
echo "$2: built: phones $(grep -c 'deslop-iphone ○' "$here/$2.log" || true)/6, servers $(grep -c 'deslop-server ○' "$here/$2.log" || true)/8 + Portfolio · npm [$(paste -sd' ' "$PUBLISHED")] · TestFlight [$(jq -r '[.[].app]|join(" ")' <<< "$up")] · build ${built}s, all $((SECONDS-start))s"
