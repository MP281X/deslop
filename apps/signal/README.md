# Signal

A multiplayer greatsword game for WebGPU browsers.

```bash
npm install --global @deslop/signal && signal
```

Open the link to start on dry ground in a shared, seeded world. Explore in any direction. The server and browser simulate movement and combat at 120 Hz on the same terrain. Returning with the same seat keeps your place. The server saves the fight between runs. Sunlit Lagoon is still at the origin: walk through its south meadow or use the admin teleports.

**Menu → Friends** lists everyone else online, even out of sight. Choose a name and confirm Teleport to land on dry ground nearby. Cancel, a departing friend or no safe landing leaves you where you are.

Gateway admins have **Menu → Dev**. Teleports, weather, spawns and combat changes affect the live lobby. Ink and collision inspection are local. Benchmark visits Cove, Bridge, Shore and Falls. It moves the admin’s own player, turns the camera and swings the sword. Finish or stop to return to Dev, without undoing the fight.

## Assets

All original art, shaders, procedural sounds and code are **CC0 1.0 (Public Domain)**.

Regenerate the CC0 scene from the repository root:

```bash
blender -b --factory-startup -t 12 --python-exit-code 1 -P apps/signal/src/dev/blender/lagoon.py
```

The Blender 4.3 recipe bakes contact AO in Cycles, packs a WebP brush and cutout atlas and writes a gzip-compressed GLB to `src/bin/lagoon.bin`. It reimports the GLB for `.scratch/signal/lagoon/cycles.png`. That material check uses a still water plane. Check the live WebGPU view for moving water, reflections, spray, light shafts and lantern bloom. Fighters and land share the ink pass. It reads normals and distance, then restores depth for combat effects.

The reader accepts the recipe's interleaved KHR_mesh_quantization layout, not arbitrary uploads. Its three primitives share one colour and cutout atlas. The submerged grid drives collision and the water surface. The walker reads the eight rim vertices of each limestone cap from the same mesh. The planks and obstacles carry their collision measurements in glTF extras. Blender marks pencil creases on the quantized terrain, one bit per directed triangle edge. Unsigned 16-bit offsets back to the first vertex at each position preserve the stroke seeds across UV seams.

### Sculpting the keepers

Run `blender -b --factory-startup --python-exit-code 1 -P apps/signal/src/dev/blender/keepers.py` from the repository root with Blender 4.3. Keep the two compressed bodies and their counts in `src/figure/carvings.json` together. The recipe packs each smooth vertex with its rigid joint and wash, and records the two adjacent normals of each ink crease. Joint numbers follow `Rig.bones`; the rest positions in `src/figure/keeper-bind.ts` are in metres, Y up, Z forward.

### Sewing the hero

Run `python3 src/dev/blender/hero.py` from `apps/signal`; it needs numpy and Pillow, which Blender's own Python has too. It writes his body, his painted sheet and the slimmer body of a friend (`src/figure/hero.bin`, `slim.bin`), the cloth at rest (`rest.json`) and the counts (`carvings.json`): keep them together. His boots and gauntlets are older than the script and lie beside it in `hero.npz`. Cloth is told in columns and rows of its solver, everything else in metres beside the joint that carries it.

### Painting a stretch

Use the same 20-byte vertex layout and 4×4 atlas as the Lagoon. The Blender recipe packs the supplied CC0 sheets in reading order: `art/atlas.webp` (cedar, granite, moss, pool) into slots 0–3, `art/nature.webp` (falls, crown, meadow, petals) into 14, 15, 10, 8. Slots count from the top left. Sample those colours with `swatch` in metres, not stretched over each triangle. Its inset and mirrored gradients keep adjacent tiles out of the mip footprint.

Mesh UVs **select a surface**, separately from the colour projection. On solid land use row zero: 0 rock, 1 path, 2 wood, 3 lamp. Mark bark with colour alpha zero. On plants use 4–6 for crown sprays, 7 for blades, 9 for grass fans, 11 for pads, 12 for blooms, 13 for ivy. Map roots to the bottom, tips to the top. Use `card` or `frond` to pack the bend pivot; the shared wind and foot contacts move the tips. On a falling sheet use 14 with V increasing from lip to pool in **flight time**, not height. Keep the UV inset from `Brush.dot` and the AO/tint in red from `pack`. Daylight, ink and reflections all consume these same meshes.
