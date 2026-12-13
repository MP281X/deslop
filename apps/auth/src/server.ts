import {NodeHttpClient} from '@effect/platform-node'

import {Effect, Layer, Schema} from 'effect'

import {McpServer} from 'effect/ai'
import {HttpServerResponse} from 'effect/http'

import {Auth} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'

import {RpcContracts} from '#contracts'

import {GitHub} from '#github/server.ts'
import {SignedAccount} from '#identity/contract.ts'
import {identityHandlers, identityHttp} from '#identity/handlers.ts'
import {Identity} from '#identity/server.ts'
import {peopleHandlers, peopleToolHandlers, peopleTools} from '#people/handlers.ts'
import {peopleResource} from '#people/mcp-app.ts'
import {requestNotifications} from '#people/notifications.ts'
import {People} from '#people/server.ts'
import {sessionsHandlers, sessionsHttp} from '#sessions/handlers.ts'
import {Sessions} from '#sessions/server.ts'
import {signInsHttp} from '#sign-ins/handlers.ts'
import {SignIns} from '#sign-ins/server.ts'
import {Tailnet} from '#tailnet/server.ts'
import icon from '#web/icon.svg'

// Identity resolves people through shared cookie sessions or the tailnet.
const layerServices = SignIns.layer.pipe(
	Layer.provideMerge(Identity.layer),
	Layer.provide(Tailnet.layer),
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
		Layer.provide(layerServices)
	),
	icon,
	// Access requests cannot be approved through a framing site.
	middleware: Effect.succeed(app =>
		Effect.map(app, HttpServerResponse.setHeader('content-security-policy', "frame-ancestors 'none'"))
	),
	routes: Layer.provide(
		Layer.mergeAll(
			requestNotifications,
			identityHttp,
			sessionsHttp,
			signInsHttp,
			layerRpc({group: RpcContracts, handlers: Layer.mergeAll(identityHandlers, peopleHandlers, sessionsHandlers)}),
			layerMcp({
				instructions: 'Manage people as an admin.',
				registrations: McpServer.toolkit(peopleTools).pipe(
					Layer.provide(peopleToolHandlers),
					Layer.merge(peopleResource)
				)
			})
		),
		layerServices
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
