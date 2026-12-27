# @deslop/components

Shared design tokens and web/iPhone primitives (`vp run --filter @deslop/components gallery`).

- **Screens.** Compose a feature in its app’s `web.ts` or `iphone.ts`. Use structural containers with `app-*` classes and a sibling `layout.css` for geometry. Use `var(--space-8)`, etc. for spacing and `--layout-*` for measured values. Controls, typography, colour and corners come from primitives; add a variant here rather than restyling a call site. Move a composition here when a second app needs it.
- **Wall, tiles, rows.** Use `shared/wall` for states and numbers, `web/tiles` and `tileList` for pictures, and `web/row` inside `ui-rows` for web lists.
- **MCP views (`web/answer`).** Put what is wrong first in its colour (rides stay in time order), nothing to tap open.
- **Delete.** Ask once (`Question` / `systemQuestion`); keep the row until its live list drops it.
- **Widget.** Every iPhone app has one widget in every Home and Lock Screen size (`/api/widget`, shared across sizes placed together), reading only the app's session. Apps choose a scene and fill it. Shared picture and figure scenes live here; the runtime wraps them with the link and spoken text.
