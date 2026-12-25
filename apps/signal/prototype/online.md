# Rebuilding with online play

This was a proposal, not a port. The small online fight used for comparison is separate. Its faults to avoid:

- Returning alone after 6.5 seconds away costs two of three health points.
- With no enemies it creates and discards an enemy every frame.
- A hook lifts a friend only on the local phone.
- Mute leaves the echo audible.
- A crowd can put the camera inside a figure.

## Boundaries

Keep the pure rules; replace the mixed page, fight and input glue. Put body and fight rules on both sides, computer players on the server, controls and camera on the client. Keep one directory per place. Split each moving object into its rule at a given time and a drawing of that state. Separate terrain, server fight and cosmetic randomness. Use one sound mixer. Run expensive bot searches less often than physics.

| Authority | Examples | What crosses the wire |
|---|---|---|
| Local player | Move, roll, climb, parry, landing on shoulders | Position, velocity and state; server checks reach and speed. Tell the other player about a pull or throw; they apply it locally. |
| Shared clock | Trains, belts, clouds, tides | Timetable and start time. Send the rider relative to the car, not the world. Never integrate elapsed frames across sleep. |
| Server | Enemies, bots, loot, run, lifts, scales, shared doors and breakable floors | Complete state on join, then changes. Send nearby weighted platforms at 10 Hz. Announce blows by shape, place and time. |

Use [far.js](wide/far.js) as the motion model. Send at 10 Hz plus state changes, 3 Hz beyond 150 m. Predict briefly, then stop. For a seesaw announce the landing up to 0.45 s early and update it if the path changes. On a 22 m/s wagon at 150 ms round trip, car-local coordinates cut disagreement from 4.7 m to 0.8 m.

## Evidence behind the plan

- **Fight:** in 100 simulated fights per case with two players and 2% loss at 150 ms, server-only judgement contradicted the defender on 26% of Doorman and 27% of Mason hits. Instead announce attacks at least 0.95 s ahead. Let the defender judge contact and number each result; discard snapshots older than the last action. This removes that disagreement by construction, not all disagreement: about 6% of local cuts missed remotely. Simulations did not establish behaviour for eight humans or every enemy.
- **Transport:** at ten updates a second with 2% loss, one socket stalled over 250 ms about eight times a minute, fifteen in bursts. Rotating across three reduced it to 0.3–0.7. Drop stale motion, sequence actions separately. This was an isolated experiment, not a deployed protocol.
- **Traffic:** eight clients in the small fight at 150 ms and 3% loss measured 52.8 KB/s and 40 messages/s per phone. A motion record measured 26 bytes packed vs 470 as text. Pushed binary changes instead of polling the world were estimated at 4 KB/s typical, 8.4 peak down and 1 up per phone.
- **Terrain:** rebuilding took 6.5–7.5 s and 680 MB under load. A packed height grid and about 36,000 solids took 4.3 MB, read in 0.09 s and occupied 57 MB shared. Bake common geometry once. Compare solid counts and positions on clients, falling back to authoritative data on mismatch. The early single-release bake assumes static solids: key geometry by version **and** town/seed or transmit collision changes for gates and varying terrain. Never trust a shared seed alone.
- **Capacity:** one moving body cost 6–10 microseconds per step; a flat Doorman fight with eight bots simulated 652 seconds in 6.6. Rough estimate for a full room: 3% of one core, not a load guarantee.

## Suggested order

The estimate was roughly 24 small changes, not a single import. First prove bare land and street, then solo movement and camera, then remote friends and shared actions, then the hero. Add country and north, enemies and finds, the Doorman, then a repeatable run. Keep the small fight reachable until that loop works. After that: beast, roofs, station, quarry, stacked and folded cities, gardens, residents and the full group ending. Use the actual boss pairings in the README. Check frame tails, network traffic and trapped runners at each step. A production rendering dependency, retirement of the small fight and changes to the online game's scope were proposals, not approvals.
