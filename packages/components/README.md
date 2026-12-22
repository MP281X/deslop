# @deslop/components

Shared design tokens (`@deslop/components/tokens`) and web/iPhone primitives (`@deslop/components/web`, `@deslop/components/native`); read a primitive's source for its arguments.

- **Tokens & scale.** Green means healthy, amber needs attention, red means failed, teal means scheduled, muted ink means inactive, and progress/new take the text colour (`new` as the one filled chip). `@deslop/lint/design-scale` and `deslop-lint styles` enforce tokens, three font weights, square radii and the 4 px spacing grid (`0`, `4`, `8`, `12`, `16`, `24`, `32` px) across web views, MCP Apps and stylesheets. The app icon identifies the app.
- **MCP views.** Reuse the web primitives through `<tool>_view`; pass `resourceDomains` to `layerMcpView` for images served from other hosts.
- **Cross-platform details.** Pair iPhone `native/tile` (`LogoTile`, `thumbnail`) with `web/status` (`Mark`, `Picture`, `Avatar`), and iPhone `native/commands` (`swipeRow`) with the same actions in the web row; `native/split` owns the screen/toolbar and `native/pane` owns rows (custom rows take a stable `rowAnchor` key across folds). A meter draws a circle with `ring`: `{size, symbol}` on iPhone, `true` on web.
- **iPhone page.** `SidebarPage` (`ios/SidebarPage.swift`) stands an app's items and account in the Duo's sidebar and hands its content the pose; `ShareCard` (`ios/ShareCard.swift`) is a share extension's card, from reading to Undo. An extension lists the shared Swift files it needs under `iphone.sharedSwift` as `@deslop/components/ios/<file>`.
- **Lists.** `web/list` draws only the rows in view, with the arrow keys and one menu per row on a right click, a resting finger or its own keys; use it for anything that can grow and `web/table` for a few rows inside an item. Widths are fixed per column, and the browser's own find sees only the rows drawn.
- **Delete.** Delete acts at once: `shared/undo` keeps what left and what opens next, and `UndoToast` offers it back for 8 s. Send deletes and Undos one at a time, in the order asked, as Stash's `Delete` does, and time each out by `undoEnds`. Ask first only for what cannot be undone.
- **One page.** `Shell` with `bar` puts one bar over list and item: the list's `filters` after the app's name, the item's and the list's `controls` before the account; `listAtEnd` stands the list on the right. `Columns` (`web/detail`) gives an item a side column where there is room.
- **Answer first.** `web/answer` leads an item or an MCP view with the one thing to know, then a line per part (`AnswerRows`) or covers (`AnswerTiles`); an MCP view draws nothing around them.
- **Charts.** `Plot` draws lines on one scale, such as an app's before its machine's, `Bars` one bar per slot. `hover` says what a slot reads under the pointer; its key is the chart's own. With a `moment` and `watch` too, a click or an arrow key picks a slot, which `picked` marks and a screen reader hears.
- **Links between apps.** `appHref` (`web/links`) is another app's address, on its subdomain or its port.

Preview all primitives in light and dark with `vp run --filter @deslop/components gallery`, or in a consuming app.
