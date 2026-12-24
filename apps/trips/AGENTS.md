# Trips intent

- **One line.** Every trip stands on one vertical line in the order it is travelled: past ones above and quiet, the next one open under the time left, the rest one row each until tapped. A ride shows its platform, coach, seats and code, or on a wide screen its ticket beside the line. A late time is orange; no old time and no name shows. One person travels, so a ride has one seat and one code; a ticket with several codes for it opens instead.
- **Updates.** Keep platforms and delays up to date from Trenitalia and Italo. FlixBus rides and flights stay supported; flights track through FlightAware.
- **Live Activity.** Show the next train, the one under way and what follows it on the Lock Screen and in the Dynamic Island, never a code. Start, update and end it automatically.
- **Order.** Trains keep their travel-day order; nothing moves under the user as the clock runs or another trip opens.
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
