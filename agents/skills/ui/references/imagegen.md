# Raster images

For new or edited bitmaps only: photos, illustrations, textures, transparent cutouts. Icons, UI chrome and vector graphics stay in the repository's SVG, HTML/CSS or icon set.

- **Codex:** the built-in `image_gen` tool; ask for a transparent background for cutouts.
- **Antigravity:** the `image-generator` subagent.
- **Claude:** `delegate_task` to Antigravity (Gemini 4 Neon) or Codex (GPT-6.3 Astra) with the brief and output path.
- **No scripts.** Never call an image API from Python or another script, or use an API key, unless asked.
- **Assets.** Copy a final project asset into the workspace; never leave the project pointing at a generator's cache or scratch. Never overwrite an existing asset unless asked; save the new one beside it (`name-v2.png`).
