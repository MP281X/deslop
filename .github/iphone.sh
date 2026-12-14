# Sourced by the two workflows and tools/build/src/mac-batch.ts with bash -eo pipefail. tools/build/src/release-steps.ts plans the TestFlight builds.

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

# From an app's folder: the Release archive TestFlight receives at $1. Ad hoc signing keeps the entitlements without a device profile.
archive_iphone() {
  prepare_iphone
  # Prebuild writes the config's version into Info.plist. The archive's version settings apply to the app and its extensions alike.
  plutil -replace CFBundleShortVersionString -string '$(MARKETING_VERSION)' ios/*/Info.plist
  plutil -replace CFBundleVersion -string '$(CURRENT_PROJECT_VERSION)' ios/*/Info.plist
  TIMEFORMAT='Xcode archive: %3Rs'
  time xcodebuild -workspace "$workspace" -scheme "$scheme" -configuration Release -destination 'generic/platform=iOS' \
    -archivePath "$1" "DEVELOPMENT_TEAM=$APPLE_TEAM_ID" CODE_SIGN_IDENTITY=- AD_HOC_CODE_SIGNING_ALLOWED=YES \
    "MARKETING_VERSION=0.1.$RELEASE_NUMBER" "CURRENT_PROJECT_VERSION=$RELEASE_NUMBER" archive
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
