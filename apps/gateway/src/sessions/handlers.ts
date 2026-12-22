import {Array, Effect, Option, Predicate, Redacted, Schema, Stream, String, Struct, pipe} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {identifyRequestOf, requireAdmin, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {
	AccessChange,
	AuthError,
	AuthReason,
	CHANGES_PATH,
	CHANGES_TYPE,
	CurrentAdmin,
	CurrentUser,
	SessionId
} from '@deslop/runtime/shared/auth'
import {ListedSession, SessionsRpcs} from '@deslop/runtime/shared/identity'

import {DirectorySession, DirectorySessions} from './contract.ts'
import {Sessions} from './server.ts'
import {browserOf} from './shared.ts'

import {authResponse} from '#identity/handlers.ts'
import {Tailnet, isTailnetAddress, machineCaller} from '#tailnet/server.ts'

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
		),
		// Stays open: each app on this machine ends what a caller has open the moment their access changes.
		route.public(
			'GET',
			CHANGES_PATH,
			authResponse(
				Effect.gen(function* () {
					const machine = yield* machineCaller(
						(yield* HttpServerRequest.HttpServerRequest).headers,
						'Only this machine may follow access'
					)
					return HttpServerResponse.stream(
						sessions.changes(machine).pipe(
							Stream.mapEffect(
								Option.match({
									onNone: () => Effect.succeed(''),
									onSome: change => Schema.encodeEffect(Schema.fromJsonString(AccessChange))(change)
								})
							),
							Stream.map(line => `${line}\n`),
							Stream.encodeText
						),
						{contentType: CHANGES_TYPE}
					)
				})
			)
		)
	])
)

export const sessionsHandlers = SessionsRpcs.toLayer(
	Effect.gen(function* () {
		const sessions = yield* Sessions
		const tailnet = yield* Tailnet
		const withHost = Effect.fnUntraced(function* (row: ListedSession) {
			const address = Option.getOrUndefined(Option.filter(row.address, isTailnetAddress))
			if (Predicate.isUndefined(address)) return row
			const found = Option.getOrUndefined(yield* Effect.option(tailnet.whois(address)))
			if (Predicate.isUndefined(found)) return row
			const name = Option.map(found.Node.Name, dns => String.split(dns, '.')[0])
			const host = pipe(
				found.Node.ComputedName,
				Option.filter(String.isNonEmpty),
				Option.orElse(() => name),
				Option.filter(String.isNonEmpty)
			)
			return ListedSession.make(Struct.assign(row, {host}))
		})
		return {
			'sessions.end': Effect.fnUntraced(function* (input) {
				const by = (yield* CurrentUser).id
				yield* sessions.revoke({by, id: input.id, person: by}, input.revoke)
			}),
			'sessions.requests': input =>
				Stream.unwrap(Effect.map(CurrentUser, user => sessions.requests(user.id, input.range))),
			'sessions.watch': (_, options) =>
				Stream.unwrap(
					Effect.map(CurrentUser, user =>
						sessions
							.watch(user.id, Option.map(identifyRequestOf(options.headers, 'verify').session, Redacted.value))
							.pipe(
								Stream.mapEffect(rows => Effect.all(Array.map(rows, withHost), {concurrency: 4})),
								Stream.changesWith(Schema.toEquivalence(Schema.Array(ListedSession)))
							)
					)
				)
		}
	})
)

export const directoryHandlers = DirectorySessions.toLayer(
	Effect.gen(function* () {
		const sessions = yield* Sessions
		return {
			'sessions.others': () =>
				Stream.unwrap(
					Effect.map(CurrentAdmin, admin =>
						Stream.map(
							sessions.others(admin.id),
							Array.map(row => DirectorySession.make(Struct.assign(row, {browser: browserOf(row.browser)})))
						)
					)
				),
			'sessions.restore': Effect.fnUntraced(function* (input) {
				const user = yield* CurrentUser
				if (input.person !== user.id) yield* requireAdmin(user, 'Only an admin can bring back someone else’s session')
				yield* sessions.restore({by: user.id, id: input.id, person: input.person}, input.revoke)
			}),
			'sessions.revoke': Effect.fnUntraced(function* (input) {
				const by = (yield* CurrentAdmin).id
				if (input.person === by) {
					return yield* AuthError.make({
						message: 'Use your own session controls.',
						reason: AuthReason.cases.Failed.make({})
					})
				}
				yield* sessions.revoke({by, id: input.id, person: input.person}, input.revoke)
			})
		}
	})
)
