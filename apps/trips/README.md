# Trips

Without a Gateway domain, the local CLI opens the board as the developer but cannot extract a real ticket. In a scratch run, seed the saved trains or stand in for Gateway and the airport list; on the real deployment, test a ticket with an approved Gateway account.

Trenitalia and Italo trains track without a key: Trips reads each operator's live board inside the tracking window and keeps the boarding platform, its last change and the delay. To verify tracking without the network, stand in for the operator, save a train inside the window, and check that its platform and delay reach an already open day. FlixBus uses the printed schedule and bays, with a link to the carrier’s tracker.

`AEROAPI_KEY` enables FlightAware for flights. Without it, Trips logs that flight tracking is off at startup and still shows saved bookings. `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID` enable Live Activities. Trips delivers changes through the running activity only.

Set `EXPO_PUBLIC_TRIPS_DEV=1` in the app's `.env` for the Simulator build: it keeps the release bundle id and registers on Apple's sandbox. Check the installed app is using the signed build's bundle and HTTPS origin before testing the share extension or the Island.
