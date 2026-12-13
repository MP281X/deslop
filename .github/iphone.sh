# Sourced by the two workflows with bash -eo pipefail. tools/build/src/release-steps.ts plans the TestFlight builds.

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
