# Signal intent

A browser game for me and up to seven friends: one small Earth of real landmarks and squeezed land between them, and fights worth learning. Approved pictures are in `art/`; the game must look like them while running, not only in stills.

## The game

- **One shared lobby.** Friends open a link, never sign in, and join the same small Earth at any moment as equals. No rooms. Phone, keyboard or controller.
- **One small Earth.** Real landmarks at true size, real land between them squeezed to walks of about two minutes, north staying north. You walk on; a boss guards the way into a landmark. Paper tears lead to friends and to landmarks you have already reached.
- **Nothing to grind.** Hidden masks give playful powers, as in Mario Odyssey. You keep a mask until a hit or death takes it. A friend standing within 1.5 m for 1.5 s lifts a fallen one; if all fall, you rise nearby.
- **Marks for like and dislike** while playing, sent to Scope, so an agent can improve the game from them.

## World

- **Landmarks and wild country.** Half cities (the best one to three parts of a city, never whole cities), half wild land between them. Each landmark takes part in the fight.
- **Full wherever you look,** near, middle and far. Walking is a pleasure, not a chore. Every gap is at least 1.4 m wide or visibly closed (6 m in fighting places), with 0.34 m body clearance and no invisible walls.
- **Weather and hour change play,** for players and enemies alike: fog hides, rain makes roofs slippery.
- **Map data and assets.** Every asset is made by us; open map data is credited in the menu and kept apart from CC0 assets; map servers see coordinates only.

## Look

- **One settled look everywhere** (`art/settled.webp`, `art/city.webp`): painted surfaces with grain, fine cross-hatching and wear; one warm hard light, long violet shade, glowing lanterns; muted natural colours with orange-red as the loudest; heavy broken hand-drawn outlines; puddles that mirror.
- **Ink world only on critical hits** (`art/ink.webp`): opens from the struck point on a fully loaded heavy or an enemy red blow, stays while the struck body flies and falls, and closes when it lands.
- **One renderer:** WebGPU with our own WGSL, streaming stretches in fixed GPU slots. No second approximate shader, no style switches, no confetti.

## Hero

- **Red hood, bone mask, nobody inside** (`art/hero.webp`): stone gauntlets and boots, red mantle and torn skirt, living ink ribbons holding the pieces together.
- **Two-handed greatsword.** On the shoulder at rest; both hands in a fight.
- **Moves made by us,** with weight and contact worked out live: feet plant and climb cleanly, nothing passes through solids or cloak.

## Fight

- **FromSoftware and Black Myth: Wukong.** Read, answer, strike. Hammering buttons never wins; patient play wins over 70 %. No auto-sliding to enemies, no endless combos.
- **Always clear what happened:** landed, blocked, parried, missed and being hit each look and sound different. White warning: parry. Red: dodge or jump.
- Health is top left, the enemy's over its head when locked. Lock is all or nothing: camera, body and mark never disagree.
- **Enemies share a few bodies** with distinct fights; the Doorman returns with nobody inside and still breaks the floor.

## Controls and speed

- Two thumbs, brush marks, no words during play. Lower left walks, lower right fights (tap cuts, hold charges, flick up jumps or parries, flick sideways dodges), middle and top turn the camera. Gestures must never be missed.
- **Playable in seconds, 120 frames a second** on an iPhone Duo, folded and open. At most 1 MB before the first picture and 1 MB per stretch; second visit from cache.

## Never

Bells, riding animals, pets, farming, building, levels, stamina, rooms, whole cities, style switches, confetti, invisible walls, endless combos, words during play. Another game's names, characters, music or art. Cute or small heroes, flat cards for people, bought or downloaded art.

## Working on it

- Finish one place in the running game before starting another. Judge from the player's camera, moving, beside its picture.
- Every check includes a player who goes everywhere: edges, falls, corners, against walls, with zero clipping over 3 cm and zero stuck time over 0.15 s.
- The rules that decide movement and hits run identically on server and phone, without a page.
- Never show me throwaway maps or old models. Give me few, finished things and stop after one round of fixes.

## Today

The world centres on an elevated Sanctuary Hub `(0, 0)` framed by four stone archways looking straight into four 260–300 m radial biome wings: Sunlit Lagoon Cove (East), Ochre Strata Canyon (South), Ember Shrine Valley (West), and Basalt Sea Sanctum (North). One Effect RPC lobby carries the same 120 Hz fight and deterministic world collision on the server and each phone over four rotated binary WebSocket lanes. The first enemy and Caged light guard Lagoon Cove, Half drawn holds Ochre Strata's viaduct and canyon amphitheater, Torn paper stalks Ember Shrine Valley, and the Doorman keeps Basalt Sea Sanctum's curved coastal boss arena; beaten, he stays away for three minutes. Paper-tear warps unlock per reached landmark, and iron grapple rings open cliff shortcuts. Every kind is one entry of `ENEMY_KINDS`. One WebGPU renderer draws the moving land, waterfalls, fighters and ink at native resolution. Workers generate the surrounding radial stretches and compress textures as you walk. Fight sound is procedural.
