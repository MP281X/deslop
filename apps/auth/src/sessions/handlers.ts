import {Effect, Schema, Stream} from 'effect'

import {Tool, Toolkit} from 'effect/ai'
import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {identifyRequestOf} from '@deslop/runtime/server/auth'
import {AuthError, CLIENT_HEADER, CurrentUser} from '@deslop/runtime/shared/auth'

import {SessionsRpcs, CookieSession} from './contract.ts'
import {Sessions} from './server.ts'

import {authResponse} from '#identity/handlers.ts'
import {isMachine} from '#identity/server.ts'

type SessionIds = typeof SessionIds.Type
const SessionIds = Schema.Array(Schema.String)

// A background delivery may check a session id without its cookie or extending its lease.
export const sessionsHttp = HttpRouter.use(router =>
	Effect.gen(function* () {
		const sessions = yield* Sessions
		yield* router.add(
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
	})
)

export const sessionsTools = Toolkit.make(
	Tool.make('list_sessions', {
		dependencies: [CurrentUser],
		description: 'List your browser sessions, newest activity first.',
		failure: AuthError,
		parameters: Tool.EmptyParams,
		success: Schema.Struct({sessions: Schema.Array(CookieSession)})
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Destructive, false)
		.annotate(Tool.Strict, true),
	Tool.make('sign_out_session', {
		dependencies: [CurrentUser],
		description: 'Sign out one of your browser sessions by the id list_sessions returns.',
		failure: AuthError,
		parameters: Schema.Struct({id: Schema.String}),
		success: Schema.Struct({id: Schema.String})
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Strict, true)
)

export const sessionsToolHandlers = sessionsTools.toLayer(
	Effect.map(Sessions, sessions => ({
		list_sessions: Effect.fnUntraced(function* () {
			return {sessions: yield* sessions.list((yield* CurrentUser).id)}
		}),
		sign_out_session: Effect.fnUntraced(function* (input) {
			yield* sessions.remove(input.id, (yield* CurrentUser).id)
			return {id: input.id}
		})
	}))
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
