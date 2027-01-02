# Signal intent

A browser game for me and up to seven friends: one endless painted country to walk, and fights worth learning. The running game must look like the approved pictures in `art/`, not only in stills.

## The game

- **One shared lobby.** Friends open a link, never sign in, and join the same world at any moment as equals. No rooms. Phone, keyboard or controller.
- **One generated country without an end.** Paths lead to settlements, shrines, water and bosses; no fixed route. Saved worlds may be thrown away. Lagoon stays as the test map.
- **Paper tears** lead to friends and to places you have already reached.
- **Nothing to grind.** A friend standing close lifts a fallen one; if all fall, you rise nearby.
- **Dev** starts any boss, enemy, hour and weather.

## World

- **Full wherever you look,** near, middle and far. Walking is a pleasure, not a chore. Every gap is wide enough to walk or visibly closed; no invisible walls.
- **Half settled, half wild.** The place takes part in the fight.
- **Weather and hour change play,** for players and enemies alike: fog hides, rain makes roofs slippery.
- Every asset is made by us.

## Look

- **One style, one shader logic, for everything, the hero included.** Normal is ink with hand-painted colour on the same lines; ink mode is the same picture without the colour.
- Muted natural colours, orange-red the loudest; heavy broken hand-drawn outlines; one hard light.
- **One renderer:** WebGPU with our own WGSL; the land streams in pieces. No second approximate shader, no confetti.

## Hero

- Red pointed hood, bone mask, nobody inside (`art/hero.webp`): chest, waist, arms and legs wound of thick ink ribbon with air between, a short torn mantle no wider than his shoulders, a jagged skirt with long tails, chunky stone boots and gauntlets, a broad sword. With nobody near he stands low and wide. He reads by his shape alone, from every side. His mix of motions stays.
- Moves made by us, with weight and contact worked out live: feet plant and climb cleanly, nothing passes through solids or cloak.

## Fight

- FromSoftware and Black Myth: Wukong. Read, answer, strike. Hammering never wins. No sliding to enemies, no endless combos.
- Landed, blocked, parried, missed and being hit each look and sound different. White warning: parry. Red: dodge or jump.
- Health is top left, the enemy's over its head when locked. Lock is all or nothing: camera, body and mark never disagree.
- Enemies share a few bodies with distinct fights.

## Controls and speed

- Two thumbs, brush marks, no words during play. Lower left walks, lower right fights (tap cuts, hold charges, flick up jumps or parries, flick sideways dodges), middle and top turn the camera. Gestures must never be missed. Settings is the model for every part of the menu.
- Playable in seconds, a second visit from cache; never under 120 frames a second on an iPhone Duo, folded and open, also in a city of many floors, open houses and many enemies.

## One way, as data

- **Enemy:** an entry in `ENEMY_KINDS`, its body in `rules/builds.ts`, its look, voice, face and light in `figure/roster.ts`. **Move:** a record in `moves({…})`. **Voice:** a record in `sound/voices.ts`.
- **Biome, structure, settlement, encounter:** records; a biome brings its own look: trees, stones, buildings, map colours; the ground's paint is still one for all, `PAINT` in `rules/highlands.ts`; a material is a row.
- **Effect:** one file and a line in `paint/effects.ts`. **Program:** the land's a row in `render/programs.ts`, a body's in `render/figure-programs.ts`, an effect's beside it.
- Handling lives in `rules/handling.ts`, what only the page feels in `hands/feel.ts`, effect values in `paint/values.ts`.
- The rules run identically on server and page, without a page. A change of values or behaviour raises `RULES`; a new enemy or move does so by itself.

## Working on it

- A change that should not be seen is proven by the same recorded inputs and matched pictures; judge the rest from the player's camera, moving, beside its picture.
- Check a player who goes everywhere: edges, falls, corners, against walls, never clipping or getting stuck.
- Never show me old models. Give me few, finished things and stop after one round of fixes.

## Never

Bells, riding animals, pets, farming, building, levels, stamina, rooms, style switches, confetti, invisible walls, words during play. Another game's names, characters, music or art. Cute or small heroes, flat cards for people. Bought or downloaded art.
