import {NodeHttpClient} from '@effect/platform-node'

import {Effect, Layer, Schema} from 'effect'

import {McpServer, Toolkit} from 'effect/ai'
import {FetchHttpClient, HttpServerResponse} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'
import {SignedAccount} from '@deslop/runtime/shared/identity'

import {RpcContracts} from '#contracts'

import {aiMeteringHandlers} from '#ai-metering/handlers.ts'
import {gatewayNotifications} from '#ai-metering/notifications.ts'
import {aiProxyHandlers, aiProxyHttp, aiProxyToolHandlers, aiProxyTools} from '#ai-proxy/handlers.ts'
import {keysResource} from '#ai-proxy/mcp-app.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {GitHub} from '#github/server.ts'
import {identityHandlers, identityHttp} from '#identity/handlers.ts'
import {Identity} from '#identity/server.ts'
import {peopleHandlers, peopleToolHandlers, peopleTools} from '#people/handlers.ts'
import {peopleResource} from '#people/mcp-app.ts'
import {People} from '#people/server.ts'
import {directoryHandlers, sessionsHandlers, sessionsHttp} from '#sessions/handlers.ts'
import {Sessions} from '#sessions/server.ts'
import {signInsHttp} from '#sign-ins/handlers.ts'
import {SignIns} from '#sign-ins/server.ts'
import {deviceHandlers} from '#tailnet/handlers.ts'
import {Tailnet} from '#tailnet/server.ts'
import {Usage} from '#usage/server.ts'
import icon from '#web/icon.svg'

const toolkit = Toolkit.merge(aiProxyTools, peopleTools)

// Gateway names every caller, its own included, through cookie sessions or the tailnet.
const layerIdentity = SignIns.layer.pipe(
	Layer.provideMerge(Identity.layer),
	Layer.provideMerge(Tailnet.layer),
	Layer.provideMerge(People.layer),
	Layer.provideMerge(Layer.mergeAll(Sessions.layer, GitHub.layer)),
	Layer.provide(Layer.succeed(NodeHttpClient.RequestInit, {redirect: 'error'}))
)

runApp({
	auth: Identity.pipe(
		Effect.map(identity =>
			Auth.makeContext((headers, purpose) =>
				identity.caller(headers, purpose, 'members').pipe(
					Effect.map(signed => SignedAccount.runtimeAccount(signed)),
					Effect.withSpan('Identity.account')
				)
			)
		),
		Layer.effectContext,
		Layer.provide(layerIdentity)
	),
	icon,
	// Access requests and keys cannot be answered through a framing site.
	middleware: Effect.succeed(app =>
		Effect.map(app, HttpServerResponse.setHeader('content-security-policy', "frame-ancestors 'none'"))
	),
	routes: Layer.mergeAll(
		Layer.provide(
			Layer.mergeAll(
				gatewayNotifications,
				aiProxyHttp,
				identityHttp,
				sessionsHttp,
				signInsHttp,
				layerRpc({
					group: RpcContracts,
					handlers: Layer.mergeAll(
						aiProxyHandlers,
						aiMeteringHandlers,
						deviceHandlers,
						identityHandlers,
						peopleHandlers,
						directoryHandlers,
						sessionsHandlers
					)
				}),
				layerMcp({
					instructions:
						'Use list_ai_keys to see which AI provider keys the user saved and whether each still works. Admins use list_people to count people and open waiting access requests.',
					registrations: McpServer.toolkit(toolkit).pipe(
						Layer.provide(Layer.mergeAll(aiProxyToolHandlers, peopleToolHandlers)),
						Layer.merge(Layer.mergeAll(keysResource, peopleResource))
					)
				})
			),
			Layer.mergeAll(Layer.provide(AiProxy.layer, FetchHttpClient.layer), layerIdentity)
		),
		Usage.layer
	),
	settings: {
		GITHUB_ADMINS: {
			description: 'GitHub user ids, comma-separated, who admit people and manage shared settings',
			flag: 'admins',
			schema: Schema.String.check(Schema.isPattern(/^\d+(?:,\d+)*$/u))
		},
		GITHUB_CLIENT_ID: {
			description: "The GitHub app's client id",
			flag: 'github-client-id',
			schema: Schema.NonEmptyString
		}
	}
})
