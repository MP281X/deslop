# Trips

Without an Auth and Gateway domain, the local CLI opens the board as the developer but cannot extract a real ticket. In a scratch run, seed the saved legs or stand in for Gateway and the airport dataset; on the real deployment, test a ticket with an authorized Auth account and Gateway access.

`AEROAPI_KEY` enables FlightAware. Without it, Trips logs that tracking is off at startup and still shows saved bookings and travel times. To verify tracking without a paid request, stand in for FlightAware, save a booked leg inside the tracking window, and check that its gate reaches an already open pass. A new match needs both booked airport codes in the response. `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID` enable Live Activities. Trips delivers changes through the running activity only. FlixBus uses the printed schedule, stops and bays, with a link to the carrier’s tracker.

Set `EXPO_PUBLIC_TRIPS_DEV=1` in the app's `.env` for the Simulator build: it keeps the release bundle id and registers on Apple's sandbox. Check the installed app is using the signed build's bundle and HTTPS origin before testing the share extension or the Island.
