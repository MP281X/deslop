# Doorman (apps/ride)

A co-op action game for 1 to 8 players in a street drawn with pen and paint. Whoever opens the link stands within seconds beside 0 to 7 friends (with computer friends filling at least two empty places) and fights the Doorman on a square that cracks and falls, with mouse and keyboard, controller or thumbs.

`vp run build` in `apps/ride`, then `node dist/server.js --port 24300` serves it to everyone who can reach that port. Open it at `/?still` for a deterministic page without network or clock (`ride.run(6)`, `ride.draw()`, `ride.setView(pos, aim)`), or `/?play=reader` to watch a computer fighter play live.

## Structure — one file and one line in a list

| Kind   | List                   | What one entry is                                                                          | Example                             |
| ------ | ---------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------- |
| Boss   | `src/bosses/list.ts`   | A `BossSpec`: blows, tells, answers, phase strings, health and slab count                  | [doorman.ts](src/bosses/doorman.ts) |
| Place  | `src/places/list.ts`   | A `PlaceSpec`: height map, homes, posts, ground items, and the town built around them      | [street.ts](src/places/street.ts)   |
| Weapon | `src/weapons/list.ts`  | A `Weapon`: reach, damage multiplier, parry window, special trait, and how it is drawn     | [blade.ts](src/weapons/blade.ts)    |
| Enemy  | `src/enemies/list.ts`  | An `EnemySpec`: health, how it thinks, warns and strikes, respawn delay                    | [blot.ts](src/enemies/blot.ts)      |
| Sky    | `src/looks/weather.ts` | The colours of light, sky and mist; its name in `src/looks/list.ts`                        | [weather.ts](src/looks/weather.ts)  |
| Friend | `src/rig/friends.ts`   | A colour, what is painted on the cape, and one small thing on the hood                     | [friends.ts](src/rig/friends.ts)    |
| Hero   | `src/rig/body.ts`      | One body for everybody; `hero.ts` dresses it, `score.ts` holds its poses. No file to fetch | [body.ts](src/rig/body.ts)          |

Pure rules (`src/rules/`, `src/bosses/`, `src/enemies/`, and the numbers in `src/places/` and `src/weapons/`) need no page or graphics and run identically in tests, on the server, and in the browser. Move timings live in one table (`src/rules/moves.ts`); what a press means at this moment is in `src/rules/meaning.ts`.

## Controls: hit, jump, dodge

|                                                                         | Thumbs                                 | Keys and mouse                          | Controller                      |
| ----------------------------------------------------------------------- | -------------------------------------- | --------------------------------------- | ------------------------------- |
| Hit, or take what lies here                                             | Tap the mark, or anywhere on the right | Left button or J                        | X                               |
| Heavy, dive in the air, or swap blades with the friend you lean towards | Hold the mark, in the air stroke down  | Hold hit                                | Hold X                          |
| Cut across                                                              | Run sideways and tap                   | Run sideways and hit                    | Stick and X                     |
| Jump                                                                    | Stroke up on the mark                  | Space                                   | A                               |
| Dodge, held to sprint                                                   | Stroke sideways or down on the mark    | Shift, K or right button                | B                               |
| Look, change target                                                     | Slide beside the mark, tap somebody    | Mouse, wheel or a fast flick, Q lets go | Right stick, press it to let go |

`src/game/touch.ts` reads fingers without a page, `input.ts` the other two, `hands.ts` draws the marks and shows each lesson until it was done once (H or ? shows them again). The page can't be zoomed or scrolled (`zoom.ts`). Bodies, the door and shields are solid at all times (`src/rules/solid.ts`).

Only cuts in rhythm count: hammering a button makes them dull. The third cut lifts nobody by itself; only what you bounce on keeps you up. The ink round an enemy is its health: the ring shrinks with every cut, its edge turns red before he strikes, and colour returns when he falls.

## Picture

`src/looks/look.ts` draws one picture: a still shadow map that is only drawn again when the ground changes, a moving one, corners and mist in small, a mirror for the puddles, paint, then the pen on top. `painter.ts` lists every program, `world.ts` the words they all know, `surface.ts` how a surface takes light. What a town is drawn as is also what the camera cannot pass (`Town.solids`). `src/game/effects.ts` holds what each event of the fight sounds and looks like.

## Networking

- Your own fighter moves at once locally and is corrected softly on authoritative events.
- Cuts, parries, bounces and dodges you see succeed are sent with their timestamps; the server validates against a short history window (`MAX_LOOKBACK`) so what you saw succeed stays a success.
- The Doorman, floor breaks, post breaks, and blots belong to the server and reach every player early enough that 150 ms of delay stays fair, including late joiners, server restarts, and phones put away and brought back.

## Asset Licences

Everything seen and heard is made for this game and **CC0 1.0 (Public Domain)**. The hero, the town, its paint and all sounds are made by code. Two shapes were cut in Blender:

- `src/figures/doorman.bin`: the Doorman, his door and his coat.
- `src/figures/blot.bin`: the small ink enemies.

## Proofs

- Unit rules & room tests: `vp test apps/ride`
- Multi-client network proof (1–8 players, 40–200 ms delay, 3% loss, restart, sleep/wake, late join, menu sync): `node tools/proof/ride-net.js`
- Frame speed proof: `node tools/proof/ride-speed.js`
- Live deploy smoke test: `node tools/proof/ride.js --home .scratch/ride-live --unit none`
