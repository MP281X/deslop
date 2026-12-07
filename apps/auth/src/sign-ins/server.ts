import {Context, DateTime, Effect, Layer, Option, Record, Schema, pipe} from 'effect'

import {Cookies} from 'effect/http'
import type {Headers} from 'effect/http'
import {SqlClient} from 'effect/sql'

import {Origins} from '@deslop/runtime/server/origins'
import {
	asAuthError,
	AuthError,
	AuthReason,
	CLIENT_HEADER,
	IdentifyRequest,
	isDenied,
	SESSION_COOKIE,
	UserId
} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'

import {returnTarget} from './shared.ts'

import {AppSignIn, CallbackParams, GitHubOAuthState} from '#github/contract.ts'
import {GitHub} from '#github/server.ts'
import {Identity} from '#identity/server.ts'
import {People} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'

function invalid(cause: unknown) {
	return AuthError.make({
		cause: Option.some(cause),
		message: 'Invalid GitHub callback',
		reason: AuthReason.cases.Refused.make({})
	})
}
export function loginCookie(state: string) {
	return `__Host-login-${state}`
}

type FinishedSignIn = {
	session: Option.Option<string>
	state: GitHubOAuthState
	target: string
	waiting: Option.Option<string>
}

type WaitingQuery = typeof WaitingQuery.Type
const WaitingQuery = Schema.Struct({...AppSignIn.fields, state: GitHubOAuthState})

function sealedBy(headers: Headers.Headers, state: GitHubOAuthState) {
	return Cookies.parseHeader(headers['cookie'] ?? '')[loginCookie(state)] ?? ''
}

export class SignIns extends Context.Service<
	SignIns,
	{
		readonly finish: (query: URLSearchParams, headers: Headers.Headers) => Effect.Effect<FinishedSignIn, AuthError>
		readonly signOut: (query: URLSearchParams, headers: Headers.Headers) => Effect.Effect<string, AuthError>
		readonly start: (
			query: URLSearchParams
		) => Effect.Effect<{sealed: string; state: GitHubOAuthState; url: string}, AuthError>
		readonly wait: (
			query: URLSearchParams,
			headers: Headers.Headers
		) => Effect.Effect<Option.Option<{state: GitHubOAuthState; target: string}>, AuthError>
	}
>()('@deslop/auth/sign-ins/server/SignIns') {
	static readonly layer = Layer.effect(
		SignIns,
		Effect.gen(function* () {
			const github = yield* GitHub
			const people = yield* People
			const sessions = yield* Sessions
			const identity = yield* Identity
			const sql = yield* SqlClient.SqlClient
			const origins = yield* Origins
			const canonical = origins.app.origin
			const local = Option.isNone(origins.domain)
			function nativeCallback(app: AppSignIn['app'], answer: URLSearchParams) {
				return new URL(`/signed-in/${app}?${answer}`, canonical).href
			}
			function accountFor(session: string, purpose: IdentifyPurpose) {
				return identity.resolve(
					IdentifyRequest.make({
						address: Option.none(),
						onBehalfOf: Option.none(),
						purpose,
						session: Option.some(session)
					}),
					'waiting'
				)
			}
			function nextOf(query: URLSearchParams) {
				return pipe(
					returnTarget(query.get('next') ?? canonical, canonical, local ? 'local' : 'public'),
					Effect.fromOption,
					Effect.mapError(() =>
						AuthError.make({
							cause: Option.none(),
							message: 'Invalid return URL',
							reason: AuthReason.cases.Refused.make({})
						})
					)
				)
			}
			return SignIns.of({
				finish: Effect.fn('SignIns.finish')(function* (query, headers) {
					const state = yield* Effect.mapError(
						Schema.decodeUnknownEffect(GitHubOAuthState)(query.get('state')),
						invalid
					)
					const pending = yield* github.resume(state, sealedBy(headers, state))
					// Only a flow this browser started hears why GitHub ended it; a callback that matches none is refused above.
					return yield* Effect.gen(function* () {
						if (query.has('error')) {
							return yield* AuthError.make({
								cause: Option.none(),
								message: 'GitHub sign-in was cancelled',
								reason: AuthReason.cases.Refused.make({})
							})
						}
						const params = yield* Effect.mapError(
							Schema.decodeUnknownEffect(CallbackParams)(Record.fromEntries(query)),
							invalid
						)
						return yield* github.finish(params.code, pending)
					}).pipe(
						Effect.flatMap(
							Effect.fnUntraced(function* (profile) {
								const person = UserId.make(`github:${profile.id}`)
								const secret = yield* sessions.create(
									(yield* people.register({id: person, name: profile.login}, profile.name, false)).id,
									Option.fromNullishOr(headers[CLIENT_HEADER]),
									headers['user-agent'] ?? 'Browser'
								)
								return {role: (yield* accountFor(secret, 'use')).role, secret}
							}, sql.withTransaction)
						),
						asAuthError('Cannot finish the sign-in'),
						Effect.flatMap(
							Effect.fnUntraced(function* (signed) {
								const app = Option.getOrUndefined(pending.app)?.app
								if (app === undefined) {
									return {
										session: Option.some(signed.secret),
										state,
										target: signed.role === 'Waiting' ? `/?${new URLSearchParams({next: pending.next})}` : pending.next,
										waiting: Option.none<string>()
									}
								}
								// Auth can show its own live account while waiting. Other apps must not receive a session until admitted.
								if (app === 'auth' || signed.role !== 'Waiting') {
									return {
										session: Option.none<string>(),
										state,
										target: nativeCallback(app, new URLSearchParams({session: signed.secret})),
										waiting: Option.none<string>()
									}
								}
								return {
									session: Option.none<string>(),
									state,
									target: `/auth/github/wait?${new URLSearchParams({app, state})}`,
									waiting: Option.some(
										yield* github.sealWaiting(state, {app, expires: pending.expires, session: signed.secret})
									)
								}
							})
						),
						// GitHub has spent the code by now, so the person lands where a new sign-in starts, told why this one failed.
						Effect.catchTag('AuthError', error =>
							Effect.succeed({
								session: Option.none<string>(),
								state,
								target: Option.match(pending.app, {
									onNone: () => `/?${new URLSearchParams({error: error.message, next: pending.next})}`,
									onSome: app => nativeCallback(app.app, new URLSearchParams({error: error.message}))
								}),
								waiting: Option.none<string>()
							})
						)
					)
				}),
				signOut: Effect.fn('SignIns.signOut')(function* (query, headers) {
					if (headers['origin'] !== new URL(canonical).origin) {
						return yield* AuthError.make({
							cause: Option.none(),
							message: 'Invalid sign-out origin; no changes committed',
							reason: AuthReason.cases.Refused.make({})
						})
					}
					const next = yield* nextOf(query)
					const secret = Cookies.parseHeader(headers['cookie'] ?? '')[SESSION_COOKIE] ?? ''
					if (secret !== '') yield* sessions.forget(secret)
					return next
				}),
				start: Effect.fn('SignIns.start')(function* (query) {
					const app = yield* query.has('app')
						? Schema.decodeUnknownEffect(AppSignIn)(Record.fromEntries(query)).pipe(
								Effect.asSome,
								Effect.mapError(cause =>
									AuthError.make({
										cause: Option.some(cause),
										message: 'Invalid app sign-in',
										reason: AuthReason.cases.Refused.make({})
									})
								)
							)
						: Effect.succeedNone
					return yield* github.start({
						app,
						next: yield* Option.match(app, {onNone: () => nextOf(query), onSome: () => Effect.succeed(canonical)})
					})
				}),
				wait: Effect.fn('SignIns.wait')(function* (query, headers) {
					const flow = yield* Effect.mapError(
						Schema.decodeUnknownEffect(WaitingQuery)(Record.fromEntries(query)),
						cause =>
							AuthError.make({
								cause: Option.some(cause),
								message: 'Invalid waiting sign-in',
								reason: AuthReason.cases.Refused.make({})
							})
					)
					function ended(error: string) {
						return Option.some({state: flow.state, target: nativeCallback(flow.app, new URLSearchParams({error}))})
					}
					const pending = Option.getOrUndefined(
						yield* Effect.option(github.openWaiting(flow.state, sealedBy(headers, flow.state)))
					)
					if (pending === undefined) return ended('The sign-in expired; sign in again')
					if (pending.app !== flow.app) {
						return yield* AuthError.make({
							cause: Option.none(),
							message: 'Invalid waiting sign-in',
							reason: AuthReason.cases.Refused.make({})
						})
					}
					return yield* pipe(
						sql.withTransaction(
							Effect.gen(function* () {
								const account = yield* accountFor(pending.session, 'verify')
								if (!DateTime.isGreaterThan(pending.expires, yield* DateTime.now)) {
									// A second request near the deadline cannot remove an approved session already sent to the app.
									if (account.role === 'Waiting') yield* sessions.forget(pending.session)
									return ended('The sign-in expired; sign in again')
								}
								if (account.role === 'Waiting') return Option.none()
								return Option.some({
									state: flow.state,
									target: nativeCallback(flow.app, new URLSearchParams({session: pending.session}))
								})
							})
						),
						asAuthError('Couldn’t check your sign-in'),
						Effect.catchIf(isDenied, () => Effect.succeed(ended('The sign-in was denied or expired; sign in again')))
					)
				})
			})
		})
	)
}
