step launch; d open $id --relaunch; sleep 25; d snapshot; shot 1-home
step share from Safari; d open com.apple.mobilesafari; sleep 8; d open com.apple.mobilesafari https://example.com; sleep 10; d snapshot -i; shot 2-safari
d press 'label="Share"' --settle; sleep 2; d snapshot -i; shot 3-sheet
d scroll down; sleep 2; d snapshot -i; shot 3b-sheet; d press 'label="Stash Dev"' --settle || true; sleep 10; shot 4-shared
sqlite3 .deslop/stash/data.sqlite '.tables' "select count(*) from notes" 2>&1
d open $id; sleep 6; d snapshot; shot 5-wall
step widget; d open com.apple.springboard; d snapshot -i; shot 6-springboard
d longpress 250 400 1500; sleep 3; d snapshot -i; shot 7-edit
