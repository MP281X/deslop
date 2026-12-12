# Recording

Capture the real build with safe fixtures. For layout use stills; for behavior record the same task and viewport on base and head (new flow: head only). Start at the deepest link that reaches the change. Label the short commit and source. If the base wasn't recorded, run it again; never relabel another build.

## Native

Use T3’s device panel and the bound `agent-device` command from `device_open`. Open the app first. Use `record start`, perform the gesture, then `record stop`; inspect the exported clip. Capture both poses for fold-sensitive changes. Browser journeys and HTML prototypes cannot prove native behavior.

## Web

Run from the worktree, replacing `references/` below with the loaded skill’s absolute references path. Use the T3 browser only when browser work was requested.

- **Run a browser journey** in one turn: `preview_recording_start`, read the helper bundle with `node references/run.js journey`, pass it + `play([...steps])` to `preview_evaluate`, then `preview_recording_stop`.
  - `'Name'` or `{click: 'Name'}` clicks the visible element with that accessible name or CSS selector (`#`, `.`, `[`, `:`, `>`).
  - `{type, into}` types into a field (must retain text); `{press}` presses a key.
  - `{drag: 'Name', by: [dx, dy]}` drags by CSS pixels; `{swipe: 'up'|'down'|'left'|'right', on?: 'Name'}` swipes across target or page; `{hold: 'Name', ms: 800}` holds without clicking.
  - `{see}` waits for text (never a timer). Click/hold passes only if URL or a static region changes; drag/hold also passes on value/`aria-valuenow` change; swipe on scroll; key on focus move. On pages with live clocks, require `see`.
  - Every step takes a `label` naming the action and field (never typed/private text). Optional `add`, `chg`, `del` (CSS selector, name, or list) dash boxes green, amber, and red on the cut. First failed step or navigation ends the run.
- **Cut:** write `{out, before: {video, startedAt, result}, after: {…}}` and run `node references/run.js cut <file.json>`. It auto-unpacks Stash's `ffmpeg`/`ffprobe`, aligns matching steps side by side, and writes `-strip.png` and `-coverage.png` beside `out`.
- **Still:** `node references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`. Use the step’s end relative to the recording start in seconds and the marked boxes plus 16 px. Keep the recording for interactions.
