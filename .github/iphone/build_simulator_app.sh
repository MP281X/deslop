build_simulator_app() {
  TIMEFORMAT='Xcode Simulator build: %3Rs'
  time xcodebuild_cached build -workspace "$workspace" -scheme "$scheme" -configuration Release -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$1" ARCHS=arm64 CODE_SIGN_IDENTITY=- "DEVELOPMENT_TEAM=$APPLE_TEAM_ID"
  products="$1/Build/Products/Release-iphonesimulator"
}
