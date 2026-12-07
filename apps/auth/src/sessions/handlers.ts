import {Effect, Schema, Stream} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {identifyRequestOf, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CLIENT_HEADER, CurrentUser} from '@deslop/runtime/shared/auth'

import {SessionsRpcs} from './contract.ts'
import {Sessions} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {isMachine} from '#identity/server.ts'

type SessionIds = typeof SessionIds.Type
const SessionIds = Schema.Array(Schema.String)

// A background delivery may check a session id without its cookie or extending its lease.
export const sessionsHttp = layerHttp(
	Effect.map(Sessions, sessions => [
		route.public(
			'POST',
			'/api/sessions/active',
			authResponse(
				Effect.gen(function* () {
					if (!isMachine((yield* HttpServerRequest.HttpServerRequest).headers[CLIENT_HEADER] ?? '')) {
						return HttpServerResponse.text('Only this machine may verify sessions', {status: 403})
					}
					const requested = yield* HttpServerRequest.schemaBodyJson(SessionIds)
					return yield* HttpServerResponse.schemaJson(SessionIds)(yield* sessions.active(requested))
				})
			)
		)
	])
)

export const sessionsHandlers = SessionsRpcs.toLayer(
	Effect.map(Sessions, sessions => ({
		'sessions.end': Effect.fnUntraced(function* (input) {
			yield* sessions.remove(input.id, (yield* CurrentUser).id)
		}),
		'sessions.requests': input =>
			Stream.unwrap(Effect.map(CurrentUser, user => sessions.requests(user.id, input.range))),
		'sessions.watch': (_, options) =>
			Stream.unwrap(
				Effect.map(CurrentUser, user => sessions.watch(user.id, identifyRequestOf(options.headers, 'verify').session))
			)
	}))
)
