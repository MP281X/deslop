---
name: screens
description: 'Load before touching anything the user can see in a web page or iPhone app: a new screen, a layout, colour, spacing, loading or fold bug, a one-line fix. Says how to try it as the user would and how to show before and after.'
---

# Screens

A repository's design system (`@deslop/components`, `@dual/ui`) is fixed: compose its parts, extend one when a need is new, never restyle one. Only a page of its own picks its palette, type and grid.

## Before a redesign

1. **History.** `pull_request_list` with `state: merged` and the screen as `query`, then each body, and the user's own messages in the planning thread.
2. **Real screens.** Look at production apps with Mobbin (`search_screens`, `search_flows`) and credit them. If it is unavailable, say so; never invent a reference. Stash's `read_page` with tag `interface` gives ideas the user saved, to weigh, not to follow.
3. **Sketch** the open question with the [page](../page/SKILL.md) skill. Build only the settled direction, in the gallery or the app.

Avoid the look AI falls into: cream and terracotta, near-black and acid green, grids of identical rounded cards, all-caps eyebrows, `A · B · C` rows, arrows on buttons, one coloured word in a headline, fade-ups and hover lifts.

## Run it

- **Web.** The project's `preview` script (Deslop: `APP=<app>` at the worktree root) serves on `127.0.0.1`, ports 20000–29999; `stop` ends it. For the phone, open it to the tailnet with `tailscale serve --bg --https=<port> http://127.0.0.1:<port>` at `https://<host>.tailnet-8c4c.ts.net`, and close it with `tailscale serve --https=<port> off`.
- **iPhone.** The Duo Simulator is on `matteopaludgnach@macbook-pro`; builds are in Deslop's `.github/releasing.md`.
- Stop your own previews, containers and processes when nobody needs them any more.

## Try it as the user

Start at the normal entry, finish the task, leave and come back. Use the hardest data: hundreds of rows, very long names, missing pictures, nothing at all, an error and its retry. Look for:

- **Loading.** Jumps, flicker or lost input on a slow first response.
- **Input.** Touch, pointer and keyboard, the right action behind each tap, labels and visible focus.
- **Size.** Resizing mid-task; on iPhone all three Duo poses and folding mid-gesture, keeping focus, scroll, selection and pending work.
- **Worse than before.** Compare with the approved picture: anything missing, moved or added unasked.

**A blind walk** is the same by a fresh agent that gets only the goal, the approved pictures, the platforms and the running builds: no diff, PR, click path or claims. It reports what it finished, where it stumbled and what it doubted. Fix all of it and replay those paths.

## Before and After

One proof per change, from real builds with the same task, data, size and crop: a clip for an interaction, a still for the rest. Record with `preview_recording_start` and `preview_recording_stop`, `preview_snapshot` with `save: true`, or T3's device command. On a PR it is one `| Before | After |` table with a row per change, uploaded as [Pull requests](../pull-requests/SKILL.md#pull-requests) says.

New photos, illustrations and textures come from Antigravity's `image-generator` subagent, or a delegate to Antigravity or Codex, never a script or an API key. Save them in the workspace beside the old one, not over it.
