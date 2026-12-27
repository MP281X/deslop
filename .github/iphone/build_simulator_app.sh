build_simulator_app() {
  TIMEFORMAT='Xcode Simulator build: %3Rs'
  time xcodebuild build -workspace "$workspace" -scheme "$scheme" -configuration Debug -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$1" ARCHS=arm64 CODE_SIGN_IDENTITY=- "DEVELOPMENT_TEAM=$APPLE_TEAM_ID"
  products="$1/Build/Products/Debug-iphonesimulator"
  local apps=("$products"/*.app)
  [[ ${#apps[@]} == 1 && -d ${apps[0]} ]] || return 1
  # React Native reads the Metro host and port from ip.txt in Debug builds.
  echo "127.0.0.1:$((30000 + $(jq -r .config.port package.json) % 10000))" > "${apps[0]}/ip.txt"
  codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "${apps[0]}"
}
