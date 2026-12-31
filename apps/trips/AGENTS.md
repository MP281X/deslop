# Trips intent

- **The line.** First glance: time left (green=time or on board, amber=go now, red=late), destination, seat, train/flight number, station/time, platform/gate, coach. Each travel day is one thick metro line bending at changes, opening on the next ride; other rides grey with transfer time; colour only what changed. Upcoming days follow below, standing beside the line only on the wide web when the open ride has no code or ticket. Tapping a ride opens it in place; on the iPhone open sideways the line stands left of the fold, never moves by itself and only lights the ride, which stands right of the fold.
- **The code.** One thumb-tap away, full screen, one at a time; on the wide web it stands beside the line, and on the iPhone open sideways it sits under the ride right of the fold.
- **The past.** Behind an icon (never text): same line in grey, newest first.
- **Adding.** Share a booking in; no add button. Its row stays at the page's foot, by name, until it was seen or let go.
- **Updates.** Refresh platforms and delays from Trenitalia and Italo; near departure the station's own RFI board names the platform first, and the timetable's planned one is never shown as it. Keep FlixBus and flights supported; track flights via FlightAware.
- **Live Activity.** Compact island: icon and minutes in ring only; expanded and Lock Screen: line between the two stations; same colour rule, updated by local clock without push. Never show a code. Start, update and end automatically.
- **Still.** Clock ticks never shift layout; reselect next ride only when rides change or on returning to the app.
- **Travel facts.** Owner preferences (airports, luggage, dates) live in Trips tools, never in code, tests or commits.
- **Proof.** On scratch data, seed saved trains or stub Gateway, airports and operators (real extraction needs `--domain` and an approved Gateway account).
