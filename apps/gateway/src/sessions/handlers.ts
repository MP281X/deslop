import {Effect, Option, Schema, Stream} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {untilStop} from '@deslop/runtime/server/held-open'
import {layerHttp} from '@deslop/runtime/server/http'
import {ACTIVE_SESSIONS_PATH, AccessChange, CHANGES_PATH, CHANGES_TYPE, SessionIds} from '@deslop/runtime/shared/auth'

import {Sessions} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {machineCaller} from '#tailnet/server.ts'

// A background delivery may check a session id without its cookie or extending its lease.
export const sessionsHttp = layerHttp(
	Effect.map(Sessions, sessions => [
		route.public(
			'POST',
			ACTIVE_SESSIONS_PATH,
			authResponse(
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					const machine = yield* machineCaller(request.headers, 'Only this machine may verify sessions')
					const requested = yield* HttpServerRequest.schemaBodyJson(SessionIds)
					return yield* HttpServerResponse.schemaJson(SessionIds)(yield* sessions.active(machine, requested))
				})
			)
		),
		// Stays open: each app on this machine ends what a browser has open the moment its session does.
		route.public(
			'GET',
			CHANGES_PATH,
			authResponse(
				Effect.gen(function* () {
					const machine = yield* machineCaller(
						(yield* HttpServerRequest.HttpServerRequest).headers,
						'Only this machine may follow access'
					)
					// A wait, not work: Scope leaves it out of speeds and alerts.
					yield* Effect.annotateCurrentSpan('rpc.stream', true)
					return HttpServerResponse.stream(
						sessions.changes(machine).pipe(
							Stream.mapEffect(
								Option.match({
									onNone: () => Effect.succeed(''),
									onSome: change => Schema.encodeEffect(Schema.fromJsonString(AccessChange))(change)
								})
							),
							Stream.map(line => `${line}\n`),
							Stream.encodeText,
							untilStop
						),
						{contentType: CHANGES_TYPE}
					)
				})
			)
		)
	])
)
