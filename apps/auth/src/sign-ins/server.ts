import {Boolean, Config, Context, DateTime, Effect, Layer, Option, Record, Schema, pipe} from 'effect'

import {Cookies} from 'effect/http'
import type {Headers} from 'effect/http'
import {SqlClient} from 'effect/sql'

import {localAuth} from '@deslop/runtime/server/auth'
import {
	AuthError,
	CLIENT_HEADER,
	IdentifyRequest,
	SESSION_COOKIE,
	UserId,
	asAuthError,
	isDenied
} from '@deslop/runtime/shared/auth'
import type {IdentifyPurpose} from '@deslop/runtime/shared/auth'

import {returnTarget} from './shared.ts'

import {Alerts} from '#alerts/server.ts'
import {AppSignIn, CallbackParams, GitHubOAuthState} from '#github/contract.ts'
import {GitHub} from '#github/server.ts'
import {Identity} from '#identity/server.ts'
import {People} from '#people/server.ts'
import {Sessions} from '#sessions/server.ts'

function invalid(cause: unknown) {
	return AuthError.make({cause, error: 'access_denied', message: 'Invalid GitHub callback'})
}
export function loginCookie(state: string) {
	return `__Host-login-${state}`
}

type FinishedSignIn = {state: GitHubOAuthState; target: string; session: Option.Option<string>; waiting?: string}

type WaitingQuery = typeof WaitingQuery.Type
const WaitingQuery = Schema.Struct({...AppSignIn.fields, state: GitHubOAuthState})

function sealedBy(headers: Headers.Headers, state: GitHubOAuthState) {
	return Cookies.parseHeader(headers['cookie'] ?? '')[loginCookie(state)] ?? ''
}

export class SignIns extends Context.Service<
	SignIns,
	{
		readonly start: (
			query: URLSearchParams
		) => Effect.Effect<{sealed: string; state: GitHubOAuthState; url: string}, AuthError>
		readonly finish: (query: URLSearchParams, headers: Headers.Headers) => Effect.Effect<FinishedSignIn, AuthError>
		readonly wait: (
			query: URLSearchParams,
			headers: Headers.Headers
		) => Effect.Effect<Option.Option<{state: GitHubOAuthState; target: string}>, AuthError>
		readonly signOut: (query: URLSearchParams, headers: Headers.Headers) => Effect.Effect<string, AuthError>
	}
>()('@deslop/auth/sign-ins/server/SignIns') {
	static readonly layer = Layer.effect(
		SignIns,
		Effect.gen(function* () {
			const scope = yield* Effect.scope
			const alerts = yield* Alerts
			const github = yield* GitHub
			const people = yield* People
			const sessions = yield* Sessions
			const identity = yield* Identity
			const sql = yield* SqlClient.SqlClient
			const canonical = yield* Config.String('APP_URL')
			const local = yield* localAuth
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
					true
				)
			}
			function nextOf(query: URLSearchParams) {
				return pipe(
					returnTarget(query.get('next') ?? canonical, canonical, local),
					Effect.fromOption,
					Effect.mapError(() => AuthError.make({error: 'access_denied', message: 'Invalid return URL'}))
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
					return yield* pipe(
						Effect.gen(function* () {
							if (query.has('error')) {
								return yield* AuthError.make({error: 'access_denied', message: 'GitHub sign-in was cancelled'})
							}
							const params = yield* Effect.mapError(
								Schema.decodeUnknownEffect(CallbackParams)(Record.fromEntries(query)),
								invalid
							)
							return yield* github.finish(params.code, pending)
						}),
						Effect.flatMap(
							Effect.fnUntraced(function* (profile) {
								const person = UserId.make(`github:${profile.id}`)
								const waiting = Option.contains(
									Option.getOrUndefined(yield* people.find(person))?.status ?? Option.none(),
									'Waiting'
								)
								const secret = yield* sessions.create(
									(yield* people.register({id: person, name: profile.login}, profile.name, false)).id,
									Option.fromNullishOr(headers[CLIENT_HEADER]),
									headers['user-agent'] ?? 'Browser'
								)
								return {person, role: (yield* accountFor(secret, 'use')).role, secret, waiting}
							}, sql.withTransaction)
						),
						asAuthError('Cannot finish the sign-in'),
						Effect.flatMap(
							Effect.fnUntraced(function* (signed) {
								if (signed.role === 'Waiting' && !signed.waiting) {
									yield* Effect.forkIn(alerts.pending(signed.person), scope)
								}
								const app = Option.getOrUndefined(pending.app)?.app
								if (app === undefined) {
									return {
										session: Option.some(signed.secret),
										state,
										target: Boolean.match(signed.role === 'Waiting', {
											onFalse: () => pending.next,
											onTrue: () => `/?${new URLSearchParams({next: pending.next})}`
										})
									}
								}
								// Auth can show its own live account while waiting. Other apps must not receive a session until admitted.
								if (app === 'auth' || signed.role !== 'Waiting') {
									return {
										session: Option.none<string>(),
										state,
										target: nativeCallback(app, new URLSearchParams({session: signed.secret}))
									}
								}
								return {
									session: Option.none<string>(),
									state,
									target: `/auth/github/wait?${new URLSearchParams({app, state})}`,
									waiting: yield* github.sealWaiting(state, {app, expires: pending.expires, session: signed.secret})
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
								})
							})
						)
					)
				}),
				signOut: Effect.fn('SignIns.signOut')(function* (query, headers) {
					if (headers['origin'] !== new URL(canonical).origin) {
						return yield* AuthError.make({
							error: 'access_denied',
							message: 'Invalid sign-out origin; no changes committed'
						})
					}
					const next = yield* nextOf(query)
					const secret = Cookies.parseHeader(headers['cookie'] ?? '')[SESSION_COOKIE]
					if (secret) yield* sessions.forget(secret)
					return next
				}),
				start: Effect.fn('SignIns.start')(function* (query) {
					const app = yield* Boolean.match(query.has('app'), {
						onFalse: () => Effect.succeedNone,
						onTrue: () =>
							pipe(
								Schema.decodeUnknownEffect(AppSignIn)(Record.fromEntries(query)),
								Effect.asSome,
								Effect.mapError(cause =>
									AuthError.make({cause, error: 'access_denied', message: 'Invalid app sign-in'})
								)
							)
					})
					return yield* github.start({
						app,
						next: yield* Option.match(app, {onNone: () => nextOf(query), onSome: () => Effect.succeed(canonical)})
					})
				}),
				wait: Effect.fn('SignIns.wait')(function* (query, headers) {
					const flow = yield* Effect.mapError(
						Schema.decodeUnknownEffect(WaitingQuery)(Record.fromEntries(query)),
						cause => AuthError.make({cause, error: 'access_denied', message: 'Invalid waiting sign-in'})
					)
					function ended(error: string) {
						return Option.some({state: flow.state, target: nativeCallback(flow.app, new URLSearchParams({error}))})
					}
					const pending = Option.getOrUndefined(
						yield* Effect.option(github.openWaiting(flow.state, sealedBy(headers, flow.state)))
					)
					if (pending === undefined) return ended('The sign-in expired; sign in again')
					if (pending.app !== flow.app) {
						return yield* AuthError.make({error: 'access_denied', message: 'Invalid waiting sign-in'})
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
