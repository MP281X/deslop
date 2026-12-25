# Doorman (apps/ride)

A co-op action game for 1 to 8 players in the Doorman's tower. Whoever opens the link stands within seconds beside 0 to 7 friends (with computer friends filling at least two empty places) and fights the Doorman on floors that crack and fall, with mouse and keyboard, controller or thumbs.

`vp run build` in `apps/ride`, then `node dist/server.js --port 24300` serves it to everyone who can reach that port. Open it at `/?still` for a deterministic page without network or clock (`ride.run(6)`, `ride.draw()`, `ride.setView(pos, aim)`), or `/?play=reader` to watch a computer fighter play live.

## Structure — one file and one line in a list

| Kind   | List                  | What one entry is                                                                    | Example                             |
| ------ | --------------------- | ------------------------------------------------------------------------------------ | ----------------------------------- |
| Boss   | `src/bosses/list.ts`  | A `BossSpec`: blows, tells, answers, phase strings, health and slab count            | [doorman.ts](src/bosses/doorman.ts) |
| Place  | `src/places/list.ts`  | A `PlaceSpec`: height map, homes, pillar stubs, ground items, and court architecture | [tower.ts](src/places/tower.ts)     |
| Weapon | `src/weapons/list.ts` | A `Weapon`: reach, damage multiplier, jump height, parry window, special trait       | [blade.ts](src/weapons/blade.ts)    |
| Enemy  | `src/enemies/list.ts` | An `EnemySpec`: pieces, wind-up, reach, respawn delay                                | [shade.ts](src/enemies/shade.ts)    |
| Look   | `src/looks/list.ts`   | A `LookVariant`: WebGL2 shader look                                                  | [look.ts](src/looks/look.ts)        |
| Hero   | `src/rig/hero.ts`     | One swappable file + `src/figures/hero.bin` (CC0)                                    | [hero.ts](src/rig/hero.ts)          |

Pure rules (`src/rules/`, `src/bosses/`, `src/places/`, `src/weapons/`, `src/enemies/`) have no DOM or WebGL imports and run identically in tests, on the server, and in the browser. Move timings live in one table (`src/rules/moves.ts`); what a press means at this moment is in `src/rules/meaning.ts`.

## Controls: hit, jump, dodge

|                                                                         | Thumbs                                 | Keys and mouse                          | Controller                      |
| ----------------------------------------------------------------------- | -------------------------------------- | --------------------------------------- | ------------------------------- |
| Hit, or take what lies here                                             | Tap the mark, or anywhere on the right | Left button or J                        | X                               |
| Heavy, dive in the air, or swap blades with the friend you lean towards | Hold the mark, in the air stroke down  | Hold hit                                | Hold X                          |
| Cut across                                                              | Run sideways and tap                   | Run sideways and hit                    | Stick and X                     |
| Jump                                                                    | Stroke up on the mark                  | Space                                   | A                               |
| Rope                                                                    | Hold the mark in the air               | Hold Space in the air                   | Hold A in the air               |
| Dodge, held to sprint                                                   | Stroke sideways or down on the mark    | Shift, K or right button                | B                               |
| Look, change target                                                     | Slide beside the mark, tap somebody    | Mouse, wheel or a fast flick, Q lets go | Right stick, press it to let go |

`src/game/touch.ts` reads fingers without a page, `input.ts` the other two, `hands.ts` draws the marks and shows each lesson until it was done once (H or ? shows them again). The page can't be zoomed or scrolled (`zoom.ts`). Bodies, the door and shields are solid at all times (`src/rules/solid.ts`).

## Networking

- Your own fighter moves at once locally and is corrected softly on authoritative events.
- Cuts, parries, bounces and dodges you see succeed are sent with their timestamps; the server validates against a short history window (`MAX_LOOKBACK`) so what you saw succeed stays a success.
- The Doorman, floor breaks, pillar breaks, and shades belong to the server and reach every player early enough that 150 ms of delay stays fair, including late joiners, server restarts, and phones put away and brought back.

## Asset Licences

All binary figure and motion assets in `src/figures/` are **CC0 1.0 (Public Domain)** or original work built on CC0 1.0 base meshes:

- `motion.bin`: Universal Animation Library 1 & 2 (Quaternius) and Adventurers Character Pack 1.0 (Kay Lousberg / KayKit) — motion data only (CC0 1.0).
- `hero.bin`: Masked hero reshaped from Blender Studio Human Base Meshes; cape, hood, mask, wraps, and sword are original (CC0 1.0).
- `doorman.bin`: Doorman reshaped from Blender Studio Human Base Meshes; door, suit, and rig are original (CC0 1.0).

## Proofs

- Unit rules & room tests: `vp test apps/ride`
- Multi-client network proof (1–8 players, 40–200 ms delay, 3% loss, restart, sleep/wake, late join, menu sync): `node tools/proof/ride-net.js`
- Frame speed proof: `node tools/proof/ride-speed.js`
- Live deploy smoke test: `node tools/proof/ride.js --home .scratch/ride-live --unit none`
