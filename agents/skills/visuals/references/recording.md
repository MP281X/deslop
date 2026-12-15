# Recording

Use safe data. Inspect the whole capture for private information. Use the [worker publishing commands](../../worker/SKILL.md#screenshots-and-video) for hosted proof.

- **Web:** for each recording, match the running entry to its local artifact or commit. Pass the bundle from `node references/run.js journey <artifact-or-commit>` plus `play([...steps])`. Give each step a safe `label`; use `see` on the action for newly visible text. A separate `see` only checks presence. Mark changes with `add`, `chg` and `del` selectors. See [step syntax](journey-step.js).
- **Cut:** use this worktree’s references path. Write `{out, before: {video, startedAt, result}, after: {…}}` and run `node references/run.js cut <file.json>`. The cut puts After on the left and prints full commit IDs or SHA-256 digests for the PR/MR’s provenance line. Omit `before` for head only. For stills and clip posters: `node references/run.js crop <video> <sec> <x,y,w,h> <viewportW> <out.png>`.
- **Chat:** show the two recordings as [clips](duo.md) side by side, each with a poster cropped from its end state. Match start, duration and viewport. Play both before sharing.
