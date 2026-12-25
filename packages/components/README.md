# @deslop/components

Shared design tokens (`@deslop/components/tokens`) and web/iPhone primitives (`@deslop/components/web`, `@deslop/components/native/*`). A primitive's source has its arguments; see them all with `vp run --filter @deslop/components gallery`.

- **Colour.** Green means healthy, amber needs attention, red means failed, and progress takes the text colour. `@deslop/lint/design-scale` and `deslop-lint styles` enforce the tokens.
- **One page.** `Shell` puts one bar over one pane; an opened page is named in that bar (`opened`) and draws none of its own. What opens over the page, such as a dialog or a toast, goes in `Screen`. On the iPhone `sidebarPage` stands the account in the Duo's sidebar.
- **Wall or tiles.** `shared/wall` is for states and numbers: the app's server describes the tiles once (`WallRpcs`) and calls `mountWall` and `registerWall`; it draws, words and catches nothing itself. `web/tiles` and `tileList` are for pictures, and take thousands as data: draw each through `tilesOf`, so one change redraws one tile.
- **Rows.** Everything listed on the web is a `web/row` inside a `ui-rows`. `web/split` puts the list beside the open item.
- **Answer first.** `web/answer` leads an item or an MCP view with the one thing to know. MCP views reuse the web primitives through `<tool>_view` and draw nothing around them.
- **One part's state.** `paneRead` and `paneNotice` (`@deslop/runtime/client/pane`) say what a part stands at and why it may be out of date, with Retry, so no app words a failure or a wait.
- **Delete.** What goes for good is asked about once: `Question` on the web, `systemQuestion` on the iPhone. The row stays until its live list drops it.
- **Share extensions.** `ShareAndForgetController` queues what was shared and closes at once. An extension lists the shared Swift files it needs under `iphone.sharedSwift` as `@deslop/components/ios/<file>`.
- **Home Screen widget.** Every iPhone app has one small widget, drawn from what its server answers on `/api/widget` (`layerWidget`). An app draws its own in `src/modules/<app>-native/widget/`, with `homeWidget` and a `WidgetScene` from `ios/widget/`; until then it shows its icon and one number (`AppWidget.swift`). The extension reads the session the app keeps and shares nothing else with it.
