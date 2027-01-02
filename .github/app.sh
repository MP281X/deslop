set -x
O=$RUNNER_TEMP/out; mkdir -p $O; cd src
D=$(xcrun simctl list devices available -j | jq -r '.devices|to_entries[]|select(.key|test("iOS-27-1"))|.value[]|select(.name=="iPhone Duo").udid')
(xcrun simctl boot $D; xcrun simctl bootstatus $D -b) > $O/boot.log 2>&1 &
vp run --filter @deslop/trips build > $O/build.log 2>&1 || { tail -50 $O/build.log; exit 1; }
gh run download $CLIENT -D $RUNNER_TEMP/client; tar -xzf $RUNNER_TEMP/client/*/client.tar.gz -C $RUNNER_TEMP; ls $RUNNER_TEMP
npm i -g agent-device@0.22.0 > /dev/null 2>&1
(node apps/trips/dist/server.js > $O/server.log 2>&1 & echo $! > /tmp/srv; sleep 6; kill $(cat /tmp/srv))
(cd apps/trips && EXPO_PUBLIC_APP_URL=http://127.0.0.1:25109 DESLOP_SIMULATOR=1 EXPO_OFFLINE=1 EXPO_NO_TYPESCRIPT_SETUP=1 env -u CI vp exec expo start --localhost --port 35109 > $O/metro.log 2>&1 &)
wait %1
xcrun simctl ui $D appearance dark
APP=$(ls -d $RUNNER_TEMP/*.app | head -1); xcrun simctl install $D "$APP"
export UDID=$D O BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$APP/Info.plist")
/usr/libexec/PlistBuddy -c Print "$APP/Info.plist" | head -60
python3 ../.github/island/app.py
