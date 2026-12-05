import {Effect, Layer} from 'effect'

import {Router} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {mountPage} from '@deslop/components/web/page'
import {AuthError} from '@deslop/runtime/shared/auth'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {GatewayApp} from '#app'
import {Copy, GatewayRoute, Open, layerGateway} from '#reads'

import {Directory} from '#gateway/web.ts'

const App = GatewayApp(Html.vocabulary, (h, screen) => Directory(h, screen))

// The page leaves for the gateway's own address and copies the MCP URL to the clipboard.
const layerActions = Layer.mergeAll(
	Open.toLayer(request =>
		Effect.as(
			leaveForSignIn(() => location.assign(request.path)),
			undefined
		)
	),
	Copy.toLayer(() =>
		Effect.tryPromise({
			catch: cause => AuthError.make({cause, message: 'Couldn’t copy MCP URL'}),
			try: () => navigator.clipboard.writeText(`${location.origin}/mcp`)
		})
	)
)

mountPage(GatewayRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(GatewayRoute), root),
		Layer.provideMerge(layerGateway, Layer.merge(layerActions, layerWebShell('gateway', {snapshots: ['/']})))
	)
)
