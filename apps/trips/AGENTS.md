# Trips intent

- **Next train.** The first screen is the next trip: the time left, then each train's platform, coach, seats and codes side by side, with a moved time or platform beside the old one struck through.
- **Updates.** Keep platforms and delays up to date from Trenitalia and Italo. FlixBus rides and flights stay supported; flights track through FlightAware.
- **Live Activity.** Show the next train, the one under way and what follows it on the Lock Screen and in the Dynamic Island, never a code. Start, update and end it automatically.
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
