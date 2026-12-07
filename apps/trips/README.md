# Trips

The T3 project's `preview` script with `APP=trips` gives Trips a scratch server and web client. Without an Auth and Gateway domain, the local CLI opens the board as the developer but cannot extract a real ticket. In a scratch run, seed the saved legs or stand in for Gateway and the airport dataset; on the real deployment, test a ticket with an authorized Auth account and Gateway access.

`AEROAPI_KEY` enables FlightAware. Without it, Trips logs that tracking is off at startup and still shows saved bookings and travel times. To verify tracking without a paid request, stand in for FlightAware, save a booked leg inside the tracking window, and check that its gate reaches an already open pass. A new match needs both booked airport codes in the response. `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID` separately enable notifications and Live Activities.

The app uses Auth and downloads updates from Trips. On the Mac, set `EXPO_PUBLIC_APP_URL` in the app's `.env` to Trips' HTTPS origin (defaults to `https://trips.mp281x.xyz`). Set `EXPO_PUBLIC_TRIPS_DEV=1` there for the Simulator build: it keeps the release bundle id and registers on Apple's sandbox. Run `vp run iphone:prepare`, install the generated project's CocoaPods dependencies, then build it with Xcode. Check the installed app is using the signed build's bundle and HTTPS origin before testing the share extension or the Island. Keep the same origin and bundle setting for `vp run build:iphone` so the update matches the installed app.

The share extension sends tickets straight to Trips with the app's Auth session. APNs starts, updates and ends the next flight in the Dynamic Island; opening Trips registers the phone's alert and ActivityKit tokens.
