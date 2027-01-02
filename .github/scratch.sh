set -x
O=$RUNNER_TEMP/out; mkdir -p $O
D=$(xcrun simctl list devices available -j | jq -r '.devices|to_entries[]|select(.key|test("iOS-27-1"))|.value[]|select(.name=="iPhone Duo").udid')
(xcrun simctl boot $D; xcrun simctl bootstatus $D -b; echo booted $SECONDS) > $O/boot.log 2>&1 &
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path); T=arm64-apple-ios27.1-simulator
N=apps/trips/src/modules/trips-native
L="$N/ios/activities/LiveActivityAttributes.swift"
build() { # id name
  local B=$RUNNER_TEMP/$2.app; mkdir -p $B/PlugIns/W.appex
  xcrun swiftc -sdk $SDK -target $T -parse-as-library -O -module-name Island .github/island/App.swift $L -o $B/Island || return 1
  xcrun swiftc -sdk $SDK -target $T -parse-as-library -O -default-isolation MainActor -module-name W -application-extension -Xlinker -e -Xlinker _NSExtensionMain \
    .github/island/Bundle.swift $L $N/activities/JourneyActivity.swift packages/components/ios/AppInks.swift -o $B/PlugIns/W.appex/W || return 1
  plist() { printf '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>%s</string><key>CFBundleExecutable</key><string>%s</string><key>CFBundleName</key><string>%s</string><key>CFBundleDisplayName</key><string>Trips</string><key>CFBundlePackageType</key><string>%s</string><key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1.0</string><key>MinimumOSVersion</key><string>27.1</string><key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array><key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>%s</dict></plist>' "$@"; }
  plist $1 Island $2 APPL '<key>NSSupportsLiveActivities</key><true/><key>NSSupportsLiveActivitiesFrequentUpdates</key><true/><key>UILaunchScreen</key><dict/><key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict><key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string><string>UIInterfaceOrientationLandscapeLeft</string><string>UIInterfaceOrientationLandscapeRight</string></array>' > $B/Info.plist
  plist $1.w W W XPC! '<key>NSExtension</key><dict><key>NSExtensionPointIdentifier</key><string>com.apple.widgetkit-extension</string></dict>' > $B/PlugIns/W.appex/Info.plist
  codesign -f -s - $B/PlugIns/W.appex; codesign -f -s - $B
}
build xyz.scratch.island Island > $O/build.log 2>&1 && build xyz.scratch.beside Beside >> $O/build.log 2>&1 || { cat $O/build.log; exit 1; }
npm i -g agent-device@0.22.0 > /dev/null 2>&1
wait
xcrun simctl ui $D appearance dark
xcrun simctl install $D $RUNNER_TEMP/Island.app; xcrun simctl install $D $RUNNER_TEMP/Beside.app
export UDID=$D O
python3 .github/island/run.py
