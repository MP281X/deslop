import {String, Context, DateTime, Effect, Layer, Option, Predicate, Record, Redacted, Schema, pipe} from 'effect'

import {Cookies} from 'effect/http'
import type {Headers} from 'effect/http'
import {SqlClient} from 'effect/sql'

import {Origins} from '@deslop/runtime/server/origins'
import {
	asAuthError,
	AuthError,
	AuthReason,
	CLIENT_HEADER,
	isDenied,
	SESSION_COOKIE,
	UserId
} from '@deslop/runtime/shared/auth'
import {returnTarget} from '@deslop/runtime/shared/identity'

import {AppSignIn, CallbackParams, GitHubOAuthState, SignInParams, WaitingSignIn} from '#github/contract.ts'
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
	session: Option.Option<Redacted.Redacted>
	state: GitHubOAuthState
	target: string
	waiting: Option.Option<string>
}

// Where a sign-in sends the browser, with the session cookie or the sealed waiting step it takes along, if any.
function finishedAt(
	state: GitHubOAuthState,
	target: string,
	cookie: {readonly session?: Redacted.Redacted; readonly waiting?: string} = {}
) {
	return {
		session: Option.fromUndefinedOr(cookie.session),
		state,
		target,
		waiting: Option.fromUndefinedOr(cookie.waiting)
	} satisfies FinishedSignIn
}

class WaitingQuery extends Schema.Class<WaitingQuery, {readonly brand: unique symbol}>('gateway/WaitingQuery')({
	...AppSignIn.fields,
	state: GitHubOAuthState
}) {}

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
>()('@deslop/gateway/sign-ins/server/SignIns') {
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
			const home = Option.match(origins.domain, {onNone: () => canonical, onSome: domain => domain.gateway.origin})
			function nativeCallback(app: AppSignIn['app'], answer: URLSearchParams) {
				return new URL(`/signed-in/${app}?${answer}`, canonical).href
			}
			function nextOf(query: URLSearchParams) {
				return pipe(
					returnTarget(query.get('next') ?? home, canonical, local ? 'local' : 'public'),
					Effect.fromOption,
					Effect.mapError(() =>
						AuthError.make({message: 'Invalid return URL', reason: AuthReason.cases.Refused.make({})})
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
								const secret = Redacted.make(
									yield* sessions.create(
										(yield* people.register({id: person, name: profile.login}, profile.name, false)).id,
										Option.fromNullishOr(headers[CLIENT_HEADER]),
										headers['user-agent'] ?? 'Browser'
									)
								)
								// Reading the new session's role is part of signing in, not a request to an app, so it counts nothing.
								return {role: (yield* identity.session(secret, 'verify')).role, secret}
							}, sql.withTransaction)
						),
						asAuthError('Cannot finish the sign-in'),
						Effect.flatMap(
							Effect.fnUntraced(function* (signed) {
								const app = Option.getOrUndefined(pending.app)?.app
								if (Predicate.isUndefined(app)) {
									return finishedAt(
										state,
										signed.role === 'Waiting' ? `${home}/?${new URLSearchParams({next: pending.next})}` : pending.next,
										{session: signed.secret}
									)
								}
								// Gateway can show its own live account while waiting. Other apps must not receive a session until admitted.
								if (app === 'gateway' || signed.role !== 'Waiting') {
									return finishedAt(
										state,
										nativeCallback(app, new URLSearchParams({session: Redacted.value(signed.secret)}))
									)
								}
								return finishedAt(state, `/auth/github/wait?${new URLSearchParams({app, state})}`, {
									waiting: yield* github.sealWaiting(
										state,
										WaitingSignIn.make({app, expires: pending.expires, session: signed.secret})
									)
								})
							})
						),
						// GitHub has spent the code by now, so the person lands where a new sign-in starts, told why this one failed.
						Effect.catchTag('AuthError', error =>
							Effect.succeed(
								finishedAt(
									state,
									Option.match(pending.app, {
										onNone: () => `${home}/?${new URLSearchParams({error: error.message, next: pending.next})}`,
										onSome: app => nativeCallback(app.app, new URLSearchParams({error: error.message}))
									})
								)
							)
						)
					)
				}),
				signOut: Effect.fn('SignIns.signOut')(function* (query, headers) {
					if (headers['origin'] !== new URL(canonical).origin) {
						return yield* AuthError.make({
							message: 'Invalid sign-out origin; no changes committed',
							reason: AuthReason.cases.Refused.make({})
						})
					}
					const next = yield* nextOf(query)
					const secret = Cookies.parseHeader(headers['cookie'] ?? '')[SESSION_COOKIE] ?? ''
					if (!String.isEmpty(secret)) yield* sessions.forget(secret)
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
					return yield* github.start(
						SignInParams.make({
							app,
							next: yield* Option.match(app, {onNone: () => nextOf(query), onSome: () => Effect.succeed(canonical)})
						})
					)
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
					if (Predicate.isUndefined(pending)) return ended('The sign-in expired; sign in again')
					if (pending.app !== flow.app) {
						return yield* AuthError.make({
							message: 'Invalid waiting sign-in',
							reason: AuthReason.cases.Refused.make({})
						})
					}
					return yield* pipe(
						sql.withTransaction(
							Effect.gen(function* () {
								const account = yield* identity.session(pending.session, 'verify')
								if (!DateTime.isGreaterThan(pending.expires, yield* DateTime.now)) {
									// A second request near the deadline cannot remove an approved session already sent to the app.
									if (account.role === 'Waiting') yield* sessions.forget(Redacted.value(pending.session))
									return ended('The sign-in expired; sign in again')
								}
								if (account.role === 'Waiting') return Option.none()
								return Option.some({
									state: flow.state,
									target: nativeCallback(flow.app, new URLSearchParams({session: Redacted.value(pending.session)}))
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
