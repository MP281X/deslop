import {NodeHttpClient} from '@effect/platform-node'

import {Effect, Function, Layer, Option, Schema, Stream} from 'effect'

import {FigureScene} from '@deslop/components/widget'
import {Callers, NOBODY, identifyRequestOf} from '@deslop/runtime/server/callers'
import {runApp} from '@deslop/runtime/server/cli'
import {layerMcp} from '@deslop/runtime/server/mcp'
import {Origins} from '@deslop/runtime/server/origins'
import {layerRpc} from '@deslop/runtime/server/rpc'
import {layerWidget, widgetOf} from '@deslop/runtime/server/widget'
import {CurrentUser} from '@deslop/runtime/shared/auth'
import {WallRpcs} from '@deslop/runtime/shared/wall'

import icon from './icon.svg'

import {gatewayNotifications} from '#ai-metering/notifications.ts'
import {aiProxyHttp} from '#ai-proxy/handlers.ts'
import {AiProxy} from '#ai-proxy/server.ts'
import {AllowedAccount, GitHub} from '#github/server.ts'
import {guestsHttp} from '#guests/handlers.ts'
import {Guests} from '#guests/server.ts'
import {identityHttp} from '#identity/handlers.ts'
import {Identity} from '#identity/server.ts'
import {Impersonations} from '#impersonations/server.ts'
import {Machine} from '#machine/server.ts'
import {peopleHttp} from '#people/handlers.ts'
import {People} from '#people/server.ts'
import {sessionsHttp} from '#sessions/handlers.ts'
import {Sessions} from '#sessions/server.ts'
import {signInsHttp} from '#sign-ins/handlers.ts'
import {SignIns} from '#sign-ins/server.ts'
import {Tailnet} from '#tailnet/server.ts'
import {gatewayToolHandlers, gatewayTools} from '#wall/mcp.ts'
import {GatewayWall} from '#wall/server.ts'

// Gateway names every caller, its own included, by cookie session, by Tailscale account or by who on this machine holds the connection.
const layerIdentity = Identity.layer.pipe(
	Layer.provideMerge(People.layer),
	Layer.provideMerge(Impersonations.layer),
	Layer.provideMerge(Layer.mergeAll(Guests.layer, Machine.layer, Sessions.layer, Tailnet.layer))
)

// What the apps ask Gateway over their connection, Gateway's own pages ask here.
const callers = Layer.provide(
	Layer.effect(
		Callers,
		Effect.gen(function* () {
			const guests = yield* Guests
			const identity = yield* Identity
			const people = yield* People
			return Callers.of({
				approved: people.approved,
				glimpse: Effect.fnUntraced(function* (headers) {
					return Option.getOrElse(yield* Effect.option(identity.caller(headers, 'verify')), Function.constant(NOBODY))
				}),
				hearEnded: (yield* Sessions).ended,
				identify: identity.caller,
				invite: guests.invite,
				refresh: identity.caller
			})
		})
	),
	layerIdentity
)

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

const group = WallRpcs.user

const handlers = group.toLayer(
	Effect.map(GatewayWall, wall =>
		group.of({
			'wall.act': (input, options) =>
				Effect.flatMap(CurrentUser, user =>
					wall.act(user, input, identifyRequestOf('gateway', options.headers, 'use'))
				),
			'wall.watch': (_, options) =>
				Stream.unwrap(
					Effect.map(CurrentUser, user => wall.watch(user, identifyRequestOf('gateway', options.headers, 'verify')))
				)
		})
	)
)

runApp({
	access: 'user',
	callers,
	everyone: true,
	icon,
	routes: Layer.provide(
		Layer.mergeAll(
			gatewayNotifications,
			aiProxyHttp,
			guestsHttp,
			identityHttp,
			peopleHttp,
			sessionsHttp,
			signIns,
			layerWidget(
				widgetOf(FigureScene),
				Effect.map(GatewayWall, wall => Effect.flatMap(CurrentUser, user => wall.widget(user.id))),
				'user'
			),
			layerRpc({group, handlers}),
			layerMcp({
				// One server holds every caller's session, which a crowd of others would push out: agents are the admin's.
				access: {list_ai_keys: 'admin', read_ai_use: 'admin'},
				handlers: gatewayToolHandlers,
				instructions:
					'Use list_ai_keys to see which AI provider keys the user saved and whether each still works, and read_ai_use for metered calls, cost and tokens by app and model, including since a given time.',
				toolkit: gatewayTools
			})
		),
		Layer.provideMerge(GatewayWall.layer, AiProxy.layer)
	),
	settings: {
		GITHUB_ADMINS: {description: "The id of the admin's GitHub account", flag: 'admins', schema: AllowedAccount},
		GITHUB_CLIENT_ID: {
			description: "The GitHub app's client id",
			flag: 'github-client-id',
			schema: Schema.NonEmptyString
		}
	},
	shared: layerIdentity
})
