# Recording

- **Recordings**, not screenshots, prove UI, captioned with their short commit: Before on base before the first edit, After on head, same steps and viewport (a new flow has only After). Start at the deepest link that reaches the change.
- **Run a browser journey** in one turn: `preview_recording_start`, bundle the helper with `node ~/.claude/skills/visuals/references/run.js journey /tmp/journey.js`, pass it + `play([...steps])` to `preview_evaluate`, then `preview_recording_stop`.
  - `'Name'` or `{click: 'Name'}` clicks the visible element with that accessible name or CSS selector (`#`, `.`, `[`, `:`, `>`).
  - `{type, into}` types into a field (must retain text); `{press}` presses a key.
  - `{drag: 'Name', by: [dx, dy]}` drags by CSS pixels; `{swipe: 'up'|'down'|'left'|'right', on?: 'Name'}` swipes across target or page; `{hold: 'Name', ms: 800}` holds without clicking.
  - `{see}` waits for text (never a timer). Click/hold passes only if URL or a static region changes; drag/hold also passes on value/`aria-valuenow` change; swipe on scroll; key on focus move. On pages with live clocks, require `see`.
  - Every step takes a `label` naming the action and field (never typed/private text). Optional `add`, `chg`, `del` (CSS selector, name, or list) dash boxes green, amber, and red on the cut. First failed step or navigation ends the run.
- **Cut:** write `{out, before: {video, startedAt, result}, after: {…}}` and run `node ~/.claude/skills/visuals/references/run.js cut <file.json>`. It auto-unpacks Stash's `ffmpeg`/`ffprobe`, keeps only differing steps, and writes `-strip.png` and `-coverage.png` beside `out`.
- **Built stills:** for each After step marking `add`, `chg`, or `del`, crop the frame at `end - startedAt` seconds (union of marked boxes + 16px) via `node ~/.claude/skills/visuals/references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`, and append `<div class=add><div class=m>Built ▶ <label></div><img src="<png>" style="width:<w>px"></div>` to a copy of the approved cards page (without `Today` or `pick`). Keep the recording in the PR.
