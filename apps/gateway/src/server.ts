import {NodeHttpClient} from '@effect/platform-node'

import {Context, Effect, Layer, Option, Redacted, Schema, pipe} from 'effect'

import {McpServer} from 'effect/ai'
import {FetchHttpClient, HttpServerResponse} from 'effect/http'
import {RpcSchema} from 'effect/rpc'

import {Auth, identifyRequestOf} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'
import {RpcMember} from '@deslop/runtime/shared/auth'

import {RpcContracts} from '#contracts'

import {aiMeteringHandlers} from '#ai-metering/handlers.ts'
import {gatewayNotifications} from '#ai-metering/notifications.ts'
import {aiProxyHandlers, aiProxyHttp, aiProxyToolHandlers, aiProxyTools} from '#ai-proxy/handlers.ts'
import {keysResource} from '#ai-proxy/mcp-app.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {AllowedAccount, GitHub} from '#github/server.ts'
import {identityHttp} from '#identity/handlers.ts'
import {Identity} from '#identity/server.ts'
import {sessionsHandlers, sessionsHttp} from '#sessions/handlers.ts'
import {Sessions, whileOpen} from '#sessions/server.ts'
import {signInsHttp} from '#sign-ins/handlers.ts'
import {SignIns} from '#sign-ins/server.ts'
import {Tailnet} from '#tailnet/server.ts'
import {Usage} from '#usage/server.ts'
import icon from '#web/icon.svg'

// Gateway names every caller, its own included, by cookie session or by Tailscale account.
const layerIdentity = SignIns.layer.pipe(
	Layer.provideMerge(Identity.layer),
	Layer.provideMerge(Tailnet.layer),
	Layer.provideMerge(Layer.mergeAll(Sessions.layer, GitHub.layer)),
	Layer.provide(Layer.succeed(NodeHttpClient.RequestInit, {redirect: 'error'}))
)

runApp({
	auth: Effect.gen(function* () {
		const identity = yield* Identity
		const sessions = yield* Sessions
		const context = Auth.makeContext((headers, purpose) =>
			Effect.withSpan(identity.caller(headers, purpose), 'Identity.account')
		)
		const member = Context.get(context, RpcMember)
		// The shared check looks at an open subscription every five minutes; Gateway knows at once that its session ended.
		return Context.add(
			context,
			RpcMember,
			RpcMember.of((effect, request) =>
				pipe(
					identifyRequestOf(request.headers, 'verify').session,
					Option.filter(() => RpcSchema.isStreamSchema(request.rpc.successSchema)),
					Option.match({
						onNone: () => member(effect, request),
						onSome: secret => whileOpen(sessions.open(Redacted.value(secret)), member(effect, request))
					})
				)
			)
		)
	}).pipe(Layer.effectContext, Layer.provide(layerIdentity)),
	icon,
	// Nothing here can be pressed through a framing site.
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
					handlers: Layer.mergeAll(aiProxyHandlers, aiMeteringHandlers, sessionsHandlers)
				}),
				layerMcp({
					instructions: 'Use list_ai_keys to see which AI provider keys the user saved and whether each still works.',
					registrations: McpServer.toolkit(aiProxyTools).pipe(
						Layer.provide(aiProxyToolHandlers),
						Layer.merge(keysResource)
					)
				})
			),
			Layer.mergeAll(Layer.provide(AiProxy.layer, FetchHttpClient.layer), layerIdentity)
		),
		Usage.layer
	),
	settings: {
		GITHUB_ADMINS: {description: 'The id of the one GitHub account let in', flag: 'admins', schema: AllowedAccount},
		GITHUB_CLIENT_ID: {
			description: "The GitHub app's client id",
			flag: 'github-client-id',
			schema: Schema.NonEmptyString
		}
	}
})
