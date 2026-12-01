# Gateway

Register `https://<gateway>/mcp` as the only server in each harness.

Use the Gateway dashboard to add and connect individual MCP servers. Connect returns to the same usage range and confirms the server only after its tools have been read. If authorization or discovery is refused, check the message beside that server. Gateway only supports providers that advertise compatible OAuth discovery and authorization.

Run `vp run build` to package the server, web client and iPhone update in `dist/`. On the Mac, run `vp run iphone:prepare` and install the generated project's CocoaPods dependencies before building the **Gateway** Release scheme. Set `EXPO_PUBLIC_APP_URL` in the app's `.env` to try another Gateway HTTPS origin. Use the same generated project and origin when exporting updates.
