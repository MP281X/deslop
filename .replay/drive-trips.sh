step launch; r open $id --relaunch; sleep 75; r snapshot; sleep 3; shot 1-home
step share from Safari; r open com.apple.mobilesafari https://example.com; allow; sleep 5; shot 2-safari
r press 'role=button label="Page Menu"'; sleep 4; r snapshot -i; shot 3-menu
r press 'label="Share"'; sleep 6; r snapshot -i; shot 3a-sheet
r scroll down; sleep 3; r snapshot -i; shot 3b-sheet
r press 'label="Trips Dev"'; sleep 15; shot 4-shared
sqlite3 .deslop/trips/data.sqlite "select count(*) from import_receipts" 2>&1; tail -3 "$out/server.log"
r open $id; sleep 8; r snapshot; shot 5-wall
step widget; r open com.apple.springboard; sleep 3; shot 6-springboard; r snapshot -i
r longpress 'label="Trips Dev"' 1300; sleep 3; r snapshot -i; shot 7-menu
