# @deslop/components

`@deslop/components/web` and `@deslop/components/native` draw the same primitives; read a primitive's source for its arguments.

- Use `@deslop/components/tokens` for colour. Green means healthy, amber needs attention and red means failed. In progress and new take the text colour, new as the one filled chip; nothing is blue. Use the inactive ink for stopped work. The app icon identifies the app.
- Use three weights and spacing of 4, 8, 12, 16 or 24 px. The design scale checks type, spacing, radii and literal colours in web views, MCP Apps and stylesheets.
- On the web, compose `web/shell` (`Screen`, `Shell`: sidebar · list · detail, folded to one column), `web/table` (the column table, its rows, cells and row targets), `web/detail` (blocks, facts and readouts), `web/status` (chips, marks, `meter` and `quantity`), `web/chart` (sparks, bars, waterfalls and trees), `web/controls` and `web/feedback` (empty states, notices and dialogs). Extend a primitive there when none fits; an app never builds or restyles an element. MCP views reuse the same primitives through their tool's `<tool>_view`; pass `resourceDomains` to `layerMcpView` for pictures served from other hosts.
- Use `native/split` for the screen and its toolbar. Use `native/pane` for lists, rows, disclosures, state marks and meters. Give custom rows a stable `rowAnchor` key to preserve their place through a fold.
- On the iPhone, `native/tile` draws `LogoTile` and `thumbnail`, and `native/commands` gives a row its swipe actions with `swipeRow`; the web marks a row with `Mark`, `Picture` or `Avatar` from `web/status` and offers the same actions in the row. A meter draws a circle with `ring`: a size and symbol on the iPhone, `true` on the web.

Build and preview the components in the app that uses them.
