import {NodeHttpClient} from '@effect/platform-node'

import {Effect, Layer, Option, Redacted, Schema, Stream} from 'effect'

import {McpServer} from 'effect/ai'
import {Digest} from 'effect/crypto'
import {FetchHttpClient, HttpServerResponse} from 'effect/http'
import type {Headers} from 'effect/http'

import {Auth, identifyRequestOf} from '@deslop/runtime/server/auth'
import {makeChanges} from '@deslop/runtime/server/changes'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp, layerRpc} from '@deslop/runtime/server/http'
import {CurrentUser} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {gatewayNotifications} from '#ai-metering/notifications.ts'
import {aiProxyHttp} from '#ai-proxy/handlers.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {AllowedAccount, GitHub} from '#github/server.ts'
import {identityHttp} from '#identity/handlers.ts'
import {Identity} from '#identity/server.ts'
import {sessionsHttp} from '#sessions/handlers.ts'
import {Sessions} from '#sessions/server.ts'
import {signInsHttp} from '#sign-ins/handlers.ts'
import {SignIns} from '#sign-ins/server.ts'
import {Tailnet} from '#tailnet/server.ts'
import {gatewayViews} from '#wall/mcp-app.ts'
import {gatewayToolHandlers, gatewayTools} from '#wall/mcp.ts'
import {GatewayWall} from '#wall/server.ts'

// Gateway names every caller, its own included, by cookie session or by Tailscale account.
const layerIdentity = SignIns.layer.pipe(
	Layer.provideMerge(Identity.layer),
	Layer.provideMerge(Tailnet.layer),
	Layer.provideMerge(Layer.mergeAll(Sessions.layer, GitHub.layer)),
	Layer.provide(Layer.succeed(NodeHttpClient.RequestInit, {redirect: 'error'}))
)

const handlers = WallRpcs.toLayer(
	Effect.map(GatewayWall, wall =>
		WallRpcs.of({
			'wall.act': Effect.fnUntraced(function* (input) {
				yield* wall.act((yield* CurrentUser).id, input)
			}),
			'wall.watch': (_, options) =>
				Stream.unwrap(
					Effect.map(CurrentUser, user =>
						wall.watch(user.id, Option.map(identifyRequestOf(options.headers, 'verify').session, Redacted.value))
					)
				)
		})
	)
)

runApp({
	auth: Effect.gen(function* () {
		const identity = yield* Identity
		// What the apps hear over their connection, Gateway's own pages hear here.
		const changes = makeChanges(yield* Digest.Digest)
		yield* (yield* Sessions).ended.pipe(
			Stream.runForEach(change => Effect.sync(() => changes.heard(change))),
			Effect.forkScoped({startImmediately: true})
		)
		function identify(headers: Headers.Headers, purpose: IdentifyPurpose) {
			return Effect.withSpan(identity.caller(headers, purpose), 'Identity.account')
		}
		return Auth.makeContext(identify, identify, changes)
	}).pipe(Layer.effectContext, Layer.provide(layerIdentity)),
	icon,
	// Nothing here can be pressed through a framing site.
	middleware: Effect.succeed(app =>
		Effect.map(app, HttpServerResponse.setHeader('content-security-policy', "frame-ancestors 'none'"))
	),
	routes: Layer.provide(
		Layer.mergeAll(
			gatewayNotifications,
			aiProxyHttp,
			identityHttp,
			sessionsHttp,
			signInsHttp,
			layerRpc({group: WallRpcs, handlers}),
			layerMcp({
				instructions:
					'Use list_ai_keys to see which AI provider keys the user saved and whether each still works, and read_ai_use for what each app and model cost and how many tokens they used.',
				registrations: McpServer.toolkit(gatewayTools).pipe(
					Layer.provide(gatewayToolHandlers),
					Layer.merge(gatewayViews)
				)
			})
		),
		Layer.provideMerge(
			GatewayWall.layer,
			Layer.mergeAll(Layer.provide(AiProxy.layer, FetchHttpClient.layer), layerIdentity)
		)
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
