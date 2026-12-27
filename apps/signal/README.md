# Signal

A greatsword game for 1–8 friends in one browser, with thumbs, mouse and keyboard, or a controller.

```bash
npm install --global @deslop/signal && signal
```

Friends who open the same link share a foundry. Add a fragment such as `#evening` to play separately. A win starts a new seed without leaving the room.

Walk with the left thumb, WASD or left stick. Tap, J or the west button cuts; hold and release, I or the right trigger strikes heavy. Flick up, Shift or the left bumper answers white; hold the parry to pin. Cut from the side while a friend holds. Flick sideways, K or the east button dodges red.

## Assets

Everything seen and heard is made for this game and **CC0 1.0 (Public Domain)**. Blender builds the foundry modules, knight, enemies and their takes. The game stitches the road sections, places the modules and solves contact on each step. The painted sheets, brush marks and ink drawings are kept as finished art.

From this directory, with Blender 4.3 and its Python environment (Pillow and NumPy for the painted sheets):

```bash
for model in ironworks forge kiln; do
  blender -b -t 4 --python-exit-code 1 -P "src/sculpt/$model.py"
done
vp fmt src/hero/moves.json src/people/kiln.json
```
