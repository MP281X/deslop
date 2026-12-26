# @deslop/components

Shared design tokens and web/iPhone primitives (`vp run --filter @deslop/components gallery`).

- **Wall, tiles, rows.** Use `shared/wall` for states and numbers, `web/tiles` and `tileList` for pictures, and `web/row` inside `ui-rows` for web lists.
- **MCP views (`web/answer`).** Put what is wrong first in its colour (rides stay in time order), nothing to tap open, overflow counted in the last row.
- **Delete.** Ask once (`Question` / `systemQuestion`); keep the row until its live list drops it.
- **Widget.** Every iPhone app has one widget in every Home and Lock Screen size (`/api/widget`, shared across sizes placed together), reading only the app's session.
