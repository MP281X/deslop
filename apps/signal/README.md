# Signal

A browser greatsword game for friends in one shared small Earth, rendered with WebGPU and our own WGSL.

```bash
npm install --global @deslop/signal && signal
```

Everyone who opens the link joins the same lobby without sign-in. Movement and combat rules run identically at 120 Hz on server and browser over a continuous land contract, with stretches built and uploaded off the main thread.

## Assets

All original art, shaders, procedural sounds and code are **CC0 1.0 (Public Domain)**. Open map data used for real landmarks is kept separate and credited in the menu.

### Author a landmark or figure

From the repository root with Blender 4.3.2, no installs:

```bash
blender -b --factory-startup -t 12 --python-exit-code 1 -P apps/signal/src/dev/blender/build.py -- apps/signal/src/dev/blender/lantern.py
```

Replace the last path with a trusted Python recipe. Start with an empty scene. Use Blender meshes, armatures and keyframes; finish in Object Mode at the first pose. Python random and Blender noise start at seed 17. The runner supplies `clay(name, linear_rgb)`, `bevel(object, metres)` and `sculpt(material, points, outward_faces, lip=0)` (returns the mesh object). Use node materials. Hide cutters from the viewport and render.

- One unit is one metre. Ground the assembled model at the world origin (Z = 0, within 1 mm); Blender (X, Y, Z) becomes Signal (X, Z, −Y). Each shell must be closed, outward and manifold. Keep the evaluated pose at or below 12,000 triangles.
- Inspect `.scratch/signal/<recipe stem>/sheet.png` before integration. Read across: four sunlit quarter turns, then full and reduced wireframes. The striped metre starts at the ground; each stripe is 10 cm.
- `source.glb` keeps the original materials, rigs and animation. `town.bin` is one static first-pose model for `formsOf`, with a 96 px LOD targeting 45% of the triangles. If no valid reduction exists, only the full mesh ships. Its generated UV atlas (top-left origin) must cover over 10% of the square. `paint.png` is diffuse colour, `ao.png` is ambient occlusion, and `brush.png` packs wear, signed curvature (neutral 0.5) and ink in RGB. These maps are separate from the parcel; the game does not load them automatically.
- The GLB and the parcel plus maps must each fit below 1,000,000 bytes. Budget other assets in the same stretch too. A failed build exits nonzero; only successful builds replace the scratch outputs. Nothing publishes to the game.

### Bake the landmark kits

```bash
blender -b --factory-startup -t 12 --python-exit-code 1 -P apps/signal/src/dev/blender/build.py -- apps/signal/src/dev/blender/landmarks.py
```

Append one or more names to build just those places. Each writes `.scratch/signal/landmarks/<place>/kit.zip` and a directory per model. The archive must fit below 1,000,000 bytes **including** the props, maps, both mesh levels and anchors. It excludes the GLBs and inspection sheets. These are authoring outputs, not a change to the live map or stretch loader.

| Place       | Models                                                                         |
| ----------- | ------------------------------------------------------------------------------ |
| `sanctuary` | `court`, `gate` (instance four times at radius 11.6 m, Y = 0.72 m, facing out) |
| `lagoon`    | `bridge`, `shrine`                                                             |
| `ochre`     | `viaduct`, `pillars`                                                           |
| `ember`     | `terrace`, `maple`                                                             |
| `basalt`    | `arena`, `ruin`, `cliff`                                                       |

Each wing also has its own `canopy`, `rocks`, `flowers` and `lantern`. Kit recipes mark whole shells with `detail()` to omit them below 96 px instead of collapsing edges through small closed parts. Both levels must pass inspection and share the same maps.

Each model's `anchors.json` uses Signal [X, Y, Z] metres relative to its ground pivot. Apply the same yaw and translation as the mesh. The front is +Z; crossings run along X.

- `bounds`: [minimum, maximum] of the evaluated model. Project onto XZ for the placement footprint, not a solid collision box.
- `decks`, `stairs`: upward-facing polygons for surfaces and individual treads, including the bridge slope per board. Use the highest surface at overlaps. These are floor bounds, not wall or railing colliders.
- `lanterns`, `grapples`: suspension points and ring centres, respectively.
