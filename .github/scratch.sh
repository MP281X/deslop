set -x
O=$RUNNER_TEMP/out; mkdir -p $O
xcodebuild -version
xcrun simctl list runtimes; xcrun simctl list devicetypes | tail -30; xcrun simctl list devices available
xcrun simctl help > $O/simctl.txt 2>&1
xcrun simctl help ui >> $O/simctl.txt 2>&1
xcrun simctl help io >> $O/simctl.txt 2>&1
for c in hinge fold device posture; do xcrun simctl help $c >> $O/simctl.txt 2>&1; done
SDK=$(xcrun --sdk iphonesimulator --show-sdk-path)
for f in WidgetKit ActivityKit _ActivityKit_SwiftUI SwiftUI SwiftUICore; do
  for i in $(find $SDK/System/Library $SDK/usr/lib/swift -path "*$f.swiftmodule/arm64*.swiftinterface" | head -1); do cp $i $O/$f.swiftinterface; done
done
which xcodegen cliclick ffmpeg
ls /Applications | head -40
ls $(xcode-select -p)/Applications
strings -a $(xcode-select -p)/Applications/Simulator.app/Contents/MacOS/Simulator | grep -i -E 'fold|hinge|posture' | head -60 > $O/simstrings.txt
ls ~/Library/Developer/CoreSimulator 2>/dev/null
find $(xcode-select -p)/Platforms/iPhoneOS.platform /Library/Developer/CoreSimulator/Profiles/DeviceTypes -iname '*duo*' | head
