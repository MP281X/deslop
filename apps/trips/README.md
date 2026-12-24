# Trips

Tracks upcoming Trenitalia and Italo trains, FlixBus rides and flights, with iPhone Live Activities.

Agents connected to `/mcp` read how you travel with `read_travel_facts` before looking for prices or planning a trip. Tell one “remember that I always want an aisle seat” and it saves the fact with `save_travel_fact`.

Without `--domain`, the local server opens the board as the developer but cannot extract tickets through Gateway. Trenitalia and Italo track without an API key by polling each operator's live board inside the tracking window for platform changes and delays. FlixBus uses the printed schedule and bays, with a link to the carrier’s tracker.

`AEROAPI_KEY` enables FlightAware for flights (without it, Trips logs that flight tracking is off and still shows saved bookings). `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID` enable Live Activities; Trips delivers updates only through a running activity.

Set `EXPO_PUBLIC_TRIPS_DEV=1` in the app's `.env` for the Simulator build: it keeps the release bundle ID, uses the `trips-dev` link scheme and registers on Apple's sandbox. Confirm the installed app uses the signed build's bundle and HTTPS origin before testing the Dynamic Island. Test shares without it, on [a build that can share](../../.github/releasing.md#simulator-builds).
