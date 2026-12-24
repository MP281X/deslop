# Trips intent

- **The line.** At first glance: the time left, where to go next, the seat and the train or flight number. A travel day is one thick metro line that bends at every change. It opens on the ride ahead: the time left (green there is time, amber go now, red late, one rule in `journey/shared.ts` for every screen of Trips), the station and its time, the number, then platform or gate, coach and seat. The other rides stand on the line in grey with the time to change, and the next days follow below with their date. Only what changed is coloured. Tapping a ride opens it where it stands.
- **The code.** One tap away under the thumb, over the whole screen and one at a time; open wide it stands beside the line.
- **The past.** Behind an icon, never a text switch: the same line in grey, newest first.
- **Adding.** Sharing a booking into the app is the only way in; there is no add button.
- **Updates.** Keep platforms and delays up to date from Trenitalia and Italo. FlixBus rides and flights stay supported; flights track through FlightAware.
- **Live Activity.** Closed, the island holds only the icon and the minutes in their ring; held open and on the Lock Screen, the line between the two stations. Green while there is time and on board, amber when it is time to go, red when late, turned by the phone's own clock without a push. Never a code. Start, update and end it automatically.
- **Still.** Nothing moves under the user as the clock runs: the next ride is chosen again only when rides come or go, or on coming back to the app.
- **Travel facts.** How the owner travels (airports, luggage, dates) is data agents read and save through Trips' tools, never written in code, tests or commits.
- **Proof.** On scratch data, seed saved trains or stand in for Gateway and the airport list (real ticket extraction needs `--domain` and an approved Gateway account); verify live tracking offline by standing in for the operator inside the tracking window and confirming platform and delay reach an open day.

Local settings go in this app’s untracked `.env`:

```dotenv
AEROAPI_KEY=
APNS_KEY=
APNS_KEY_ID=
APNS_TEAM_ID=
# EXPO_PUBLIC_TRIPS_DEV=1
```
