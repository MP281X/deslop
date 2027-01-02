step launch; d open $id --relaunch; sleep 25; d snapshot; shot 1-home
step share from Safari; d open com.apple.mobilesafari https://example.com; sleep 6; d snapshot -i; shot 2-safari
d press 'label="Share"' --settle; sleep 2; d snapshot -i; shot 3-sheet
d scroll down --until 'label="Stash"'; d press 'label="Stash"' --settle; sleep 6; shot 4-shared
sqlite3 .deslop/stash/data.sqlite '.tables' "select count(*) from notes" 2>&1
d open $id; sleep 6; d snapshot; shot 5-wall
step widget; d open com.apple.springboard; d snapshot -i; shot 6-springboard
d longpress 300 560 1500; sleep 2; d snapshot -i; shot 7-edit
