# Signal · the big land

A playable reference, not the online game. Every friend here is a computer player. From the clone root, with stock Python 3:

```sh
python3 -m http.server --bind localhost --directory apps/signal/prototype
```

Open [the game](http://localhost:8000/wide/) in a WebGL 2 browser. No build, package install, account or other files. Serve this folder, **not** just `wide`: the page uses sibling modules and a root script. The two Three.js r188 modules in `hero` are one library ([MIT](hero/LICENSE)).

Move with WASD, look with the mouse, left click to strike or parry, right click to roll, Space to jump (hold in air to glide), F for the beast, Q to lock. On touch, steer on the left and use the marks on the right. Compare at 382×678 and 1512×982.

## Jump in

Append these to `/wide/`. No query starts a run. Use `&friends=3` for three companions or `&play=good` to watch a computer take your place.

| Start | Query | Small → big | What the route teaches |
|---|---|---|---|
| Street | `?run=0` | — | Walk through the red gate; use this street to judge paint and scale |
| Red roofs | `?place=roofs` | Prompter → Understudy | Glide in pursuit; look for a double without a shadow |
| Folded city | `?place=folded` | Latch → Doorman | Carry speed through doors; vary your answer to his blows |
| Drowned gardens | `?place=gardens` | Heron → Stray | Read the wake; draw the mouth out with bait |
| Quarry | `?place=quarry` | Cairn → Mason | Climb what looked like rock and break the right stone |
| Stacked city | `?place=stacked` | Ballast → Plumb | Cross moving floors and reach the weight by its cable |
| Station | `?place=station` | Signal → Conductor | Board moving trains and turn them against her |

Add `&part=stage` for the boss. For the north try `?part=end&end=one&friends=3&play=good` (also `all` or `none`); wait through the last boss's death and flight. For light alone: `?run=0&dev&sky=2` (0 sun, 1 rain, 2 night). These inspection modes bypass the normal run.

## Find the source

| Start here | Follow it to |
|---|---|
| [Page](wide/main.js) | [Play loop](wide/play.js), [first frames](wide/first.js), [controls](hands/read.js) |
| [Land](wide/regions.js) | Region name + `.js` and its prefixed files. [Heights](wide/land.js), [workers](wide/world.js), [shared shape builder](wide/rec.js), [collision](wide/solid.js) |
| [Movement](wide/move.js) | [Camera](wide/eye.js), [two bodies](wide/pair.js), [riding](wide/ride.js), [help](wide/help.js) |
| [Fight](wide/fight/rules.js) | [Page binding](wide/fight/index.js), [route](wide/fight/places.js), [run](wide/fight/run.js), [small bosses](wide/fight/little.js), big bosses by name, [ending](wide/fight/ending.js) |
| [Figures](look/body.js) | [Hero](look/cast.js), [gear](look/gear.js), [enemies](wide/foes/index.js), [people](wide/folk.js) |
| [Look](look/paint.js) | [Materials](wide/kit.js), [sheets](wide/sheets.js), [weather](wide/year.js), render passes in main |
| [Sound](feel-a/sound.js) | [Fight voices](wide/fight/sound.js), regional `*-sound.js` files |
| [Run dice](wide/dice.js) | `?seed=3`, region `*-run.js`, [finds](wide/fight/finds.js) |

Read [decisions](decisions.md) for intent, [state](state.md) for what actually landed, [measurements](speed.md) for costs and [online plan](online.md) for the rebuild.

## Optional tools, from here

The game reads all 19 figure files directly. With Blender 5.3, `blender -b --factory-startup --python wide/foes/tools/mason.py -- . data` **overwrites** the matching binary. Substitute the figure name; `trio.py` makes thief, stilts and choir. `forge.py` and `little.py` are helpers. The four-byte little-endian header length precedes a JSON directory and arrays; see [loader](wide/foes/kit.js).

Use modern Node (24+) for the browser-free probes. These are exploratory scripts, not a passing suite. Read their first lines for arguments.

```sh
node wide/fight/tools/ending.mjs 3 one 10
node wide/fight/tools/climb.mjs good 1 3
node wide/tools/apart.mjs doorman 0.15 0.02 10 own
node look/tools/reach.mjs
node look/tools/motion/mo.mjs "$PWD"
node wide/tools/gardens-dump.mjs land.json
LAND=land.json node wide/tools/wild.mjs
```

The last pair writes and reads approximate solids, not a live world. For door probes use `node wide/tools/node-dump.mjs` instead: it writes folded-only land.json, gates.json and doors.json in the current directory. Then run `LAND=land.json node wide/tools/doors.mjs`. Event probes require a matching event dump. Local capture, telemetry and deployment services are not part of this archive.
