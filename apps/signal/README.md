# Signal

A multiplayer greatsword game for WebGPU browsers.

```bash
npm install --global @deslop/signal && signal
```

Open the link to join the shared Sunlit Lagoon. Everyone fights in the same lobby. The server and browser run movement and combat at 120 Hz, using the same geometry for the cove, bridge and falls. The server saves the fight between runs.

**Menu → Friends** lists everyone else online, even out of sight. Choose a name and confirm Teleport to land on dry ground nearby. Cancel, a departing friend or no safe landing leaves you where you are.

Gateway admins have **Menu → Dev**. Teleports, weather, spawns and combat changes affect the live lobby. Ink and collision inspection are local. Quick visits Cove and Bridge; Full also visits Shore and Falls. Both move the admin’s own player, turn the camera and swing the sword. Finish or stop to return to Dev, without undoing the fight.

## Assets

All original art, shaders, procedural sounds and code are **CC0 1.0 (Public Domain)**.

Regenerate the CC0 scene from the repository root:

```bash
blender -b --factory-startup -t 12 --python-exit-code 1 -P apps/signal/src/dev/blender/lagoon.py
```

The Blender 4.3 recipe bakes contact AO in Cycles, paints a brush and cutout atlas and writes a gzip-compressed GLB to `src/bin/lagoon.bin`. It reimports the GLB for `.scratch/signal/lagoon/cycles.png`. That material check uses a still water plane. Check the live WebGPU view for moving water, reflections, spray, light shafts and lantern bloom. The ink pass reads world normals and distance, then copies the original depth back before the fighters draw.

The reader accepts the recipe's interleaved KHR_mesh_quantization layout, not arbitrary uploads. Its three primitives share one colour and cutout atlas. The submerged grid drives collision and the water surface. The walker reads the eight rim vertices of each limestone cap from the same mesh. The planks and obstacles carry their collision measurements in glTF extras. Blender marks pencil creases on the quantized terrain, one bit per directed triangle edge. Unsigned 16-bit offsets back to the first vertex at each position preserve the stroke seeds across UV seams.
