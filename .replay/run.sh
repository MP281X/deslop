#!/bin/bash
here=$(cd "$(dirname "$0")" && pwd); cd "$here/clone"; git config user.name r; git config user.email r@r
export REAL_NODE=$(node -p process.execPath)
c() { git add -A; git commit -qnm "$1" || exit 1; }
s() { bash "$here/step.sh" "${3:-clone}" "$1" "$2" || { tail -20 "$here/$1.log"; exit 1; }; }
# The same commit built whole in another folder, without any cache: what it finds changed was missed.
clean() { rm -rf "$here/other"; git clone -q "$here/clone" "$here/other"; s "$1" "$2" other; }
undo() { git revert -n "$1" || exit 1; c "$2"; }
s 01-first 1
case $1 in
A)
echo "More words." >> apps/stash/README.md; echo "- x" >> apps/trips/AGENTS.md; echo "x" >> agents/skills/deslop/SKILL.md; c docs; s 02-docs-only 2
undo 3015fa269a "shared library"; s 03-shared-library-1667 3
clean 03-clean-rebuild 4
undo HEAD revert; s 04-its-revert 5
;;
B)
echo "// replay" >> packages/share/ios/ShareUploads.swift; c share; s 05-share-code-only 6
printf '\0' >> apps/purcit-in-ostarie/src/festival/festa-sm.avif; c asset; s 06-asset 7
git diff 145e848b4f^ 145e848b4f -- pnpm-lock.yaml | git apply -R -3 || exit 1; c "lock 1671"; s 07-lockfile-1671 8
;;
C)
vp install --no-frozen-lockfile > "$here/up.log" 2>&1 || vp update > "$here/up.log" 2>&1; git diff --stat -- pnpm-lock.yaml | tail -1; c "newest packages"; s 08-newest-packages 9
clean 08-clean-rebuild 10
;;
D)
sed -i 's/max-old-space-size=2048/max-old-space-size=3072/' tools/build/src/server.ts; c toolchain; s 09-build-tool 11
undo f6cc708c91 gateway; undo 381c1dcbf5 signal; REFUSE=gateway s 10-gateway-refused-by-npm 12
echo "More words." >> apps/stash/README.md; c docs; s 11-docs-after-that 13
undo HEAD~2 "gateway again, superseded"; undo 027ccac8d7 "trips opm"; s 12-one-release-for-two-merges 14
clean 12-clean-rebuild 15
;;
esac
