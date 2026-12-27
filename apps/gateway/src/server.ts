import {NodeHttpClient} from '@effect/platform-node'

import {Effect, Layer, Option, Redacted, Schema, Stream} from 'effect'

import {FigureScene} from '@deslop/components/widget'
import {Auth, identifyRequestOf} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {Origins} from '@deslop/runtime/server/origins'
import {layerWidget, widgetOf} from '@deslop/runtime/server/widget'
import {CurrentUser} from '@deslop/runtime/shared/auth'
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
import {gatewayToolHandlers, gatewayTools} from '#wall/mcp.ts'
import {GatewayWall} from '#wall/server.ts'

// Gateway names every caller, its own included, by cookie session or by Tailscale account.
const layerIdentity = Identity.layer.pipe(Layer.provideMerge(Tailnet.layer), Layer.provideMerge(Sessions.layer))

// Without a domain every caller is the developer, and nobody signs in.
const signIns = Layer.unwrap(
	Effect.map(Origins, origins =>
		Option.isNone(origins.domain)
			? Layer.empty
			: signInsHttp.pipe(
					Layer.provide(SignIns.layer),
					Layer.provide(GitHub.layer),
					Layer.provide(Layer.succeed(NodeHttpClient.RequestInit, {redirect: 'error'}))
				)
	)
)

const handlers = WallRpcs.toLayer(
	Effect.map(GatewayWall, wall =>
		WallRpcs.of({
			'wall.act': input => Effect.flatMap(CurrentUser, user => wall.act(user.id, input)),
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
		return Auth.makeContext(identity.caller, identity.caller, (yield* Sessions).ended)
	}).pipe(Layer.effectContext, Layer.provide(layerIdentity)),
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			gatewayNotifications,
			aiProxyHttp,
			identityHttp,
			sessionsHttp,
			signIns,
			layerWidget(
				widgetOf(FigureScene),
				Effect.map(GatewayWall, wall => Effect.flatMap(CurrentUser, user => wall.widget(user.id)))
			),
			layerRpc({group: WallRpcs, handlers}),
			layerMcp({
				handlers: gatewayToolHandlers,
				instructions:
					'Use list_ai_keys to see which AI provider keys the user saved and whether each still works, and read_ai_use for metered calls, cost and tokens by app and model, including since a given time.',
				toolkit: gatewayTools
			})
		),
		Layer.provideMerge(GatewayWall.layer, Layer.mergeAll(AiProxy.layer, layerIdentity))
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
