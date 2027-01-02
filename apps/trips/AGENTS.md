# Trips intent

- **What comes next.** The open ride says first how long until the next change (the loudest thing; green=time or on board, amber=go now or tight, red=late or broken), where, and from which platform to which, with the way between; on board, the current ride is one thin row over it. Draw only platforms the operator named, never a station map or a walking time. Under it the rest of the day runs down one thin line, other rides grey with their transfer time; trains wear their operator's sign.
- **The days.** Opens on the next ride; upcoming days follow below, standing beside the line only on the wide web when the open ride has no code or ticket. Tapping a ride opens it in place; on the iPhone open sideways the line stands left of the fold, never moves by itself and only lights the ride, which stands right of the fold.
- **The code.** One thumb-tap away, full screen, one at a time; on the wide web it stands beside the line, and on the iPhone open sideways it sits under the ride right of the fold.
- **The past.** Behind an icon (never text): same line in grey, newest first.
- **Adding.** Share a booking in; no add button. Its row stays at the page's foot, by name, until it was seen or let go.
- **Updates.** Refresh platforms and delays from Trenitalia and Italo; near departure the station's own RFI board names the platform first, and the timetable's planned one is never shown as it. Keep FlixBus and flights supported; track flights via FlightAware.
- **Live Activity.** Closed, two numbers in every state: how long at one end (+delay until it is time to go), platform or gate at the other, one size, each over a small sign, never cut, shrunk or swapped; alone, how long. Always one step ahead: on board the platform is the next ride's, or where the last one gets in. Expanded, Lock Screen and home widget keep the same two sides. Same colour rule, updated by local clock without push. Never show a code. Start, update and end automatically.
- **Still.** Clock ticks never shift layout; reselect next ride only when rides change or on returning to the app.
- **Travel facts.** Owner preferences (airports, luggage, dates) live in Trips tools, never in code, tests or commits.
- **Proof.** On scratch data, seed saved trains or stub Gateway, airports and operators (real extraction needs `--domain` and an approved Gateway account).
