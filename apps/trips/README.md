# Trips

Tracks Trenitalia and Italo trains, FlixBus rides and flights, with iPhone Live Activities. Install: `npm install --global @deslop/trips && trips service install --domain <domain>`.

- `AEROAPI_KEY` enables FlightAware; `APNS_KEY`, `APNS_KEY_ID` and `APNS_TEAM_ID` enable Live Activities.
- Set `EXPO_PUBLIC_TRIPS_DEV=1` in `.env` for Simulator Dynamic Island (sandbox, `trips-dev` scheme); test shares without it on [a build that can share](../../agents/skills/deslop/references/releasing.md#simulator-builds).
