import {Effect, Layer} from 'effect'

import {McpServer} from 'effect/ai'
import {HttpServerResponse, FetchHttpClient} from 'effect/http'

import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'
import {Port} from '@deslop/runtime/shared/schema'

import {RpcContracts} from '#contracts'

import {aiMeteringHandlers} from '#ai-metering/handlers.ts'
import {gatewayNotifications} from '#ai-metering/notifications.ts'
import {aiProxyHandlers, aiProxyHttp, aiProxyToolHandlers, aiProxyTools} from '#ai-proxy/handlers.ts'
import {keysResource} from '#ai-proxy/mcp-app.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {directoryHandlers} from '#identity/handlers.ts'
import {Usage} from '#usage/server.ts'
import icon from '#web/icon.svg'

runApp({
	icon,
	middleware: Effect.succeed(app =>
		Effect.map(app, HttpServerResponse.setHeader('content-security-policy', "frame-ancestors 'none'"))
	),
	routes: Layer.mergeAll(
		Layer.provide(
			Layer.mergeAll(
				gatewayNotifications,
				aiProxyHttp,
				layerRpc({
					group: RpcContracts,
					handlers: Layer.mergeAll(aiProxyHandlers, aiMeteringHandlers, directoryHandlers)
				}),
				layerMcp({
					instructions: 'Use list_ai_keys to see which AI provider keys the user saved and whether each still works.',
					registrations: McpServer.toolkit(aiProxyTools).pipe(
						Layer.provide(aiProxyToolHandlers),
						Layer.merge(keysResource)
					)
				})
			),
			Layer.provide(AiProxy.layer, FetchHttpClient.layer)
		),
		Usage.layer
	),
	settings: {AUTH_PORT: {description: 'Local Auth service port', flag: 'auth-port', schema: Port}}
})
