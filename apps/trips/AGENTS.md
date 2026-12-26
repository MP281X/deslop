# Trips intent

- **The line.** First glance: time left, destination, seat, train/flight number. Each travel day is one thick metro line bending at changes, opening on the next ride: time left (green=time, amber=go now, red=late; one rule in `journey/shared.ts` across Trips), station and time, number, platform/gate, coach, seat. Other rides appear grey on the line with transfer time; upcoming days follow by date, on the wide web beside it, else below. Colour only what changed. Tapping a ride opens it in place; on the iPhone open sideways the line stands left of the fold, never moves by itself and only lights the ride, which stands right of it.
- **The code.** One thumb-tap away, full screen, one at a time; unfolded it sits beside the line, on the iPhone under the ride it is for.
- **The past.** Behind an icon (never text): same line in grey, newest first.
- **Adding.** Share a booking in; no add button. Its row stays at the page's foot, by name, until it was seen or let go.
- **Updates.** Refresh platforms and delays from Trenitalia and Italo. Keep FlixBus and flights supported; track flights via FlightAware.
- **Live Activity.** Compact island: icon and minutes in ring only; expanded and Lock Screen: line between the two stations. Green (there is time, or on board), amber (go now), red (late), updated by local clock without push. Never show a code. Start, update and end automatically.
- **Still.** Clock ticks never shift layout; reselect next ride only when rides change or on returning to the app.
- **Travel facts.** Owner preferences (airports, luggage, dates) live in Trips tools, never in code, tests or commits.
- **Proof.** On scratch data, seed saved trains or stub Gateway and airports (real extraction needs `--domain` and an approved Gateway account). Verify live tracking offline by stubbing the operator in the tracking window and confirming platform/delay reach an open day.
