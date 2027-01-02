#!/bin/bash
# The built app on a Duo Simulator of this runner, with its own server and Metro: launch, a share from Safari, a widget.
here=$(cd "$(dirname "$0")" && pwd); out=$RUNNER_TEMP/out; mkdir -p "$out"; a=$APP; id=xyz.mp281x.scratch.$a
port=$((20000 + $(jq .config.port apps/$a/package.json) % 10000)); metro=$((port + 10000))
step() { echo; echo "######## $*"; }
app=$(ls -d "$RUNNER_TEMP"/client/*.app); pb=/usr/libexec/PlistBuddy; e=$RUNNER_TEMP/e.plist
for b in "$app"/PlugIns/*.appex "$app"/Extensions/*.appex "$app"; do [ -d "$b" ] || continue
  codesign -d --entitlements "$e" --xml "$b" 2>/dev/null; old=$($pb -c 'Print CFBundleIdentifier' "$b/Info.plist")
  new=${old/xyz.mp281x./xyz.mp281x.scratch.}; $pb -c "Set CFBundleIdentifier ${new/.dev/}" "$b/Info.plist"; codesign -f -s - --entitlements "$e" "$b"
  plutil -p "$b/Info.plist" | grep -i "displayname\|deslop\|principal"; codesign -d --entitlements - --xml "$b" 2>/dev/null | plutil -p - | grep -i "group" -A2
  echo "$(basename "$b") $($pb -c 'Print CFBundleIdentifier' "$b/Info.plist") $($pb -c 'Print DeslopServer' "$b/Info.plist" 2>/dev/null)"
done
step server and Metro
(cd apps/$a && vp exec deslop-server > "$out/build.log" 2>&1); ls apps/$a/dist
REAL=$(node -p process.execPath); "$REAL" apps/$a/dist/server.js > "$out/server.log" 2>&1 &
(cd apps/$a; EXPO_PUBLIC_APP_URL=http://127.0.0.1:$port EXPO_OFFLINE=1 EXPO_NO_TYPESCRIPT_SETUP=1 env -u CI vp exec expo start --localhost --port $metro > "$out/metro.log" 2>&1) &
xcrun simctl list runtimes; xcrun simctl list devices available
udid=$(xcrun simctl list devices available -j | jq -r '[.devices | to_entries[] | select(.key | test("iOS-27-[1-9]")) | .value[] | select(.name | test("^iPhone [0-9]+( Pro)?$"))][0].udid // empty')
[ -n "$udid" ] || udid=$(xcrun simctl create Duo com.apple.CoreSimulator.SimDeviceType.iPhone-Duo); xcrun simctl list devices | grep "$udid"
xcrun simctl bootstatus "$udid" -b > /dev/null; xcrun simctl install "$udid" "$app"; xcrun simctl get_app_container "$udid" $id groups
npm i --prefix "$RUNNER_TEMP/ad" agent-device@0.22.0 > /dev/null 2>&1
d() { echo "\$ $*"; "$RUNNER_TEMP/ad/node_modules/.bin/agent-device" "$@" --platform ios --udid "$udid" --session proof 2>&1 | cut -c1-240 | head -${LINES_MAX:-60}; }
# The runner's Simulator answers late now and then.
r() { local i; for i in 1 2 3; do d "$@" > "$RUNNER_TEMP/last"; grep -q "^Error" "$RUNNER_TEMP/last" || break; sleep 6; done; cat "$RUNNER_TEMP/last"; }
# The question iOS puts at the first launch covers everything after it.
allow() { local i; for i in 1 2 3 4 5 6; do d snapshot -i > "$RUNNER_TEMP/last"; if grep -q '"Allow"' "$RUNNER_TEMP/last"; then r press 'label="Allow"'; sleep 3; return; fi; sleep 5; done; echo 'no question'; }
shot() { d screenshot "$out/$1.png" > /dev/null; }
d settings appearance dark; time d prepare ios-runner
curl -s -o /dev/null -w 'bundle %{http_code} %{size_download}\n' "http://127.0.0.1:$metro/src/iphone/main.bundle?platform=ios&dev=true" ; curl -s "http://127.0.0.1:$metro/status"; curl -s -o /dev/null -w ' server %{http_code}\n' "http://127.0.0.1:$port/"
source "$here/drive-$a.sh"
step after; tail -5 "$out/server.log"; tail -15 "$out/metro.log"; ls -R .deslop | head -20
xcrun simctl spawn "$udid" log show --last 12m --style compact --predicate "process CONTAINS[c] \"$a\" AND messageType >= error" 2>/dev/null | tail -60 > "$out/errors.log"; grep -ci "crash\|fatal" "$out/errors.log"; ls ~/Library/Logs/DiagnosticReports 2>/dev/null | grep -i "$a"
