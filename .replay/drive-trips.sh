step launch; r open $id --relaunch; sleep 75; r snapshot; r alert accept; sleep 3; shot 1-home
step share from Photos; r open com.apple.mobileslideshow; sleep 12; r snapshot -i; shot 2-photos
r press 'label="Continue"'; sleep 4; r snapshot -i; shot 2b-photos
r press 200 300; sleep 5; r snapshot -i; shot 2c-photo
r press 'label="Share"'; sleep 6; r snapshot -i; shot 3a-sheet
r scroll down; sleep 3; r snapshot -i; shot 3b-sheet
r press 'label="Trips Dev"'; sleep 15; shot 4-shared
sqlite3 .deslop/trips/data.sqlite "select count(*) from import_receipts" 2>&1; tail -3 "$out/server.log"
r open $id; sleep 8; r snapshot; shot 5-home
step widget; r open com.apple.springboard; sleep 3; shot 6-springboard; r snapshot -i
r longpress 'label="Trips Dev"' 1300; sleep 3; r snapshot -i; shot 7-menu
