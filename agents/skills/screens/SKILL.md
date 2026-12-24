---
name: screens
description: 'Load before touching anything the user can see in a web page or iPhone app: a new screen, a layout, colour, spacing, loading or fold bug, a one-line fix. Says how to try it as the user would and how to show before and after.'
---

# Screens

The repo's design system (`@deslop/components`, `@dual/ui`) is fixed: compose or extend its parts, never restyle them. Only standalone pages pick palette, type and grid.

## Before a redesign

1. **History.** `pull_request_list` (`state: merged`, screen as `query`), read bodies and user messages in the planning thread.
2. **Real screens.** Check production apps via Mobbin (`search_screens`, `search_flows`) and credit them; if unavailable, say so, never invent references. Stash `read_page` tag `interface` has saved ideas to weigh, not copy.
3. **Sketch** open questions with [page](../page/SKILL.md). Build only the settled direction in gallery or app.

Avoid AI clichés: cream/terracotta, near-black/acid green, identical rounded-card grids, all-caps eyebrows, `A · B · C` rows, button arrows, single coloured headline words, fade-ups, hover lifts.

## Run it

- **Web.** Project `preview` script (Deslop: `APP=<app>` at worktree root) serves `127.0.0.1`, ports 20000–29999; `stop` ends it. Expose to phone: `tailscale serve --bg --https=<port> http://127.0.0.1:<port>` (`https://<host>.tailnet-8c4c.ts.net`); close with `tailscale serve --https=<port> off`.
- **iPhone.** Duo Simulator on `matteopaludgnach@macbook-pro`; builds in Deslop's `.github/releasing.md`.
- Stop your previews, containers and processes when done.

## Try it as the user

Start at normal entry, finish the task, leave and return. Test hardest data: hundreds of rows, long names, missing images, empty, error and retry. Check:

- **Loading.** Jumps, flicker or lost input on slow first response.
- **Input.** Touch, pointer, keyboard; right action per tap, labels, visible focus.
- **Size.** Mid-task resize; iPhone all three Duo poses and mid-gesture fold keeping focus, scroll, selection, pending work.
- **Regressions.** Compare to approved picture for missing, moved or unasked changes.

**Blind walk:** fresh agent given only goal, approved pictures, platforms and running builds on scratch data (no diff, PR, click path or claims). Reports completed flows, stumbles, doubts. Fix all and replay.

## Before and After

One proof per change from real builds (same task, data, size, crop): clip for interactions, still otherwise. Record via `preview_recording_start`/`preview_recording_stop`, `preview_snapshot` (`save: true`), or T3 device command. On PRs: one `| Before | After |` table, uploaded per [Pull requests](../pull-requests/SKILL.md#pull-requests).

Generate photos, illustrations and textures via Antigravity `image-generator` subagent or delegate to Antigravity/Codex, never scripts or API keys. Save beside the old file, not over it.
