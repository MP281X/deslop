import {Effect, Stream} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {untilStop} from '@deslop/runtime/server/held-open'
import {layerHttp} from '@deslop/runtime/server/http'
import {ACTIVE_SESSIONS_PATH, CHANGES_PATH, SessionIds} from '@deslop/runtime/shared/auth'

import {Sessions} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {Machine} from '#machine/server.ts'

// A background delivery may check a session id without its cookie or extending its lease.
export const sessionsHttp = layerHttp(
	Effect.gen(function* () {
		const sessions = yield* Sessions
		const machine = yield* Machine
		return [
			route.guest(
				'POST',
				ACTIVE_SESSIONS_PATH,
				authResponse(
					Effect.gen(function* () {
						const request = yield* HttpServerRequest.HttpServerRequest
						const app = yield* machine.app(request.headers, 'Only this machine may verify sessions')
						const requested = yield* HttpServerRequest.schemaBodyJson(SessionIds)
						return yield* HttpServerResponse.schemaJson(SessionIds)(yield* sessions.active(app, requested))
					})
				)
			),
			// Stays open: each app on this machine ends what a browser has open the moment its session does.
			route.guest(
				'GET',
				CHANGES_PATH,
				authResponse(
					Effect.gen(function* () {
						const app = yield* machine.app(
							(yield* HttpServerRequest.HttpServerRequest).headers,
							'Only this machine may follow access'
						)
						// A wait, not work: Scope leaves it out of speeds and alerts.
						yield* Effect.annotateCurrentSpan('rpc.stream', true)
						return HttpServerResponse.stream(
							sessions.changes(app).pipe(
								Stream.map(line => `${line}\n`),
								Stream.encodeText,
								untilStop
							)
						)
					})
				)
			)
		]
	})
)
