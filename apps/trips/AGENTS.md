# Trips intent

- **Next train.** The first screen is the next train: platform, coach, seat and how late it runs, with the booked time struck through. Delay minutes show wherever a train does.
- **Updates.** Keep platforms and delays up to date from Trenitalia and Italo. FlixBus rides and flights stay supported; flights track through FlightAware.
- **Live Activity.** Show the next train on the Lock Screen and in the Dynamic Island. Start, update and end it automatically.
- **Order.** Trains keep their travel-day order; nothing moves under the user as the clock runs.
- **Proof.** On scratch data, seed saved trains or stand in for Gateway and the airport list (real ticket extraction needs `--domain` and an approved Gateway account); verify live tracking offline by standing in for the operator inside the tracking window and confirming platform and delay reach an open day.

Local settings go in this app’s untracked `.env`:

```dotenv
AEROAPI_KEY=
APNS_KEY=
APNS_KEY_ID=
APNS_TEAM_ID=
# EXPO_PUBLIC_TRIPS_DEV=1
```
