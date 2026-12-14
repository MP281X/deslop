# template-app

After generating the app, run `vp install` at the workspace root. `vp run build` in the app puts the server and web client in `dist/` for one npm package and checks the iPhone bundle. Run `vp run preview` to build and serve just the web client and server.

On a Mac, set `EXPO_PUBLIC_APP_URL` in the app's `.env` to the server's HTTPS origin (defaults to `https://template-app.mp281x.xyz`), then run `vp exec deslop-iphone prepare` and install the generated project's CocoaPods dependencies. Build its Release scheme in Xcode; phones get new versions only as new builds. Expo runs locally; there is no Expo account or service. Links such as `template-app:///?item=first&pane=item` open the same item as `/?item=first&pane=item` on the web.

The iPhone uses Auth's tailnet identity or GitHub sign-in. For GitHub, register the app slug and signed bundle ID in Auth. Set `EXPO_PUBLIC_AUTH_URL` in the app's `.env` for a different Auth HTTPS origin; it defaults to `https://auth.mp281x.xyz`. Common service commands live in the [runtime contract](../../packages/runtime/README.md).
