# template-app

After generating the app, run `vp install` at the workspace root. `vp run build` in the app builds the parts it has into `dist/`, for one npm package. Run `vp run preview` to build and serve them without the iPhone app. Common service commands live in the [runtime contract](../../packages/runtime/README.md).

A part exists when its files are there: `src/web` for a page, `src/iphone` for an iPhone app, and a feature's `mcp.ts` and `mcp-app.ts` for its tools and their view. `vp run check` names what the manifest lacks or no longer needs.

<!-- part: iphone -->

On a Mac, set `EXPO_PUBLIC_APP_URL` in the app's `.env` to the server's HTTPS origin (defaults to `https://template-app.mp281x.xyz`), then follow [iPhone builds](../../packages/runtime/README.md#iphone-builds). Expo runs locally; there is no Expo account or service. A link such as `template-app:///?item=first&pane=item` opens that item.

The iPhone uses Gateway's tailnet identity or GitHub sign-in. For GitHub, `config.iphone.signIn` registers the app slug and signed bundle IDs with Gateway. Set `EXPO_PUBLIC_GATEWAY_URL` in the app's `.env` for a different Gateway HTTPS origin; it defaults to `https://gateway.mp281x.xyz`.

<!-- end part -->
