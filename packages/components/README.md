# @deslop/components

`@deslop/components/web` and `@deslop/components/native` draw the same primitives; read a primitive's source for its arguments.

- Use `@deslop/components/tokens` for colour. Green means healthy, amber needs attention, red means failed and blue means in progress or new. Use the inactive ink for stopped work. The app icon identifies the app.
- Use three weights and spacing of 4, 8, 12, 16 or 24 px. The design scale checks type, spacing, radii and literal colours in web views, MCP Apps and stylesheets.
- Use `web/split` for the full-width shell, header actions, range, segments, sections and facts. A column's `status` puts the open item's `Row.State` beside its title; a section takes its count, a caption that reads its marks and what holds for the whole group; a fact takes the symbol of its kind; a sidebar page takes a picture and its share as a short bar. Use `web/row` for rows, `Row.State`, `meter` and `quantity`, a bar or ring before its figure, in a provider's own colour with `brand`. Use `web/plot` for a reading over the range as a line in its state's colour. MCP views reuse those controls; pass `resourceDomains` to `layerMcpView` for pictures served from other hosts.
- Use `native/split` for the screen and its toolbar. Pass the time range to the column. Use `native/pane` for lists, rows, disclosures, state marks and meters. Give custom rows a stable `rowAnchor` key to preserve their place through a fold.
- Both platforms expose `LogoTile` and `thumbnail` in their tile module. Give the meter a ring size to draw a circle.

- The web ignores a row's `swipe`: the web view offers a swipe's action in the row's menu.

Build and preview the components in the app that uses them.
