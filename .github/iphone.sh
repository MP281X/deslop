# Sourced by the Xcode jobs with bash -eo pipefail.

# What Xcode is asked to build, each run from an app's folder. Expo fingerprints .github/iphone for every app,
# so any byte changed there uploads every app or rebuilds every Simulator client; what needs saying about them is said here.
# prepare_iphone generates the Xcode project and installs its pods, then names its workspace and scheme.
# build_simulator_app, after it, is the Simulator app as the Mac builds it in full: ad hoc signing for the embedded extensions, only for the Apple silicon host.
# archive_iphone writes the Release archive TestFlight receives to $1. Ad hoc signing keeps the entitlements without a device profile.
for recipe in prepare_iphone build_simulator_app archive_iphone; do
  # shellcheck source=/dev/null
  source "${BASH_SOURCE[0]%/*}/iphone/$recipe.sh"
done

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
