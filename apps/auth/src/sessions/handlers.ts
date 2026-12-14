import {Effect, Option, Redacted, Schema, Stream} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {identifyRequestOf, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CurrentUser, SessionId} from '@deslop/runtime/shared/auth'

import {SessionsRpcs} from './contract.ts'
import {Sessions} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {machineCaller} from '#tailnet/server.ts'

export type SessionIds = typeof SessionIds.Type
export const SessionIds = Schema.Array(SessionId)

// A background delivery may check a session id without its cookie or extending its lease.
export const sessionsHttp = layerHttp(
	Effect.map(Sessions, sessions => [
		route.public(
			'POST',
			'/api/sessions/active',
			authResponse(
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					const machine = yield* machineCaller(request.headers, 'Only this machine may verify sessions')
					const requested = yield* HttpServerRequest.schemaBodyJson(SessionIds)
					return yield* HttpServerResponse.schemaJson(SessionIds)(yield* sessions.active(machine, requested))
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
		'sessions.endIdle': Effect.fnUntraced(function* (input, options) {
			yield* sessions.endIdle(
				input,
				(yield* CurrentUser).id,
				Option.map(identifyRequestOf(options.headers, 'verify').session, Redacted.value)
			)
		}),
		'sessions.watch': (input, options) =>
			Stream.unwrap(
				Effect.map(CurrentUser, user =>
					sessions.watch(
						user.id,
						Option.map(identifyRequestOf(options.headers, 'verify').session, Redacted.value),
						input.range
					)
				)
			)
	}))
)
