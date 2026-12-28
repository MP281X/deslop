import {Effect, Function, Schema} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {route} from './auth.ts'
import {layerHttp} from './http.ts'

import type {CurrentUser, MemberAccess} from '#shared/auth.ts'

// What an app's widget shows in every size, on the Home Screen and the Lock Screen: its scene, what VoiceOver says of it, and where in the app a tap leads.
export function widgetOf<Scene extends Schema.Top>(scene: Scene) {
	return Schema.Struct({link: Schema.String, scene, spoken: Schema.String})
}

// Serves the app's Home Screen widget to whoever Gateway lets in. On a failure the phone keeps showing what it last knew.
export function layerWidget<A, I, E, E2, R>(
	codec: Schema.Codec<A, I>,
	read: Effect.Effect<Effect.Effect<A, E, CurrentUser>, E2, R>,
	access: MemberAccess
) {
	return layerHttp(
		Effect.map(read, answer => [
			route[access](
				'GET',
				'/api/widget',
				answer.pipe(
					Effect.flatMap(found =>
						HttpServerResponse.schemaJson(codec)(found, {headers: {'cache-control': 'no-store'}})
					),
					Effect.tapCause(cause => Effect.logWarning('The widget could not be read', cause)),
					Effect.orElseSucceed(Function.constant(HttpServerResponse.empty({status: 503})))
				)
			)
		])
	)
}
