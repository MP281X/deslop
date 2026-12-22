import {Context, Effect, Layer, Option, Record, Redacted, Schema, String, pipe} from 'effect'

import {Cookies} from 'effect/http'
import type {Headers} from 'effect/http'

import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, AuthReason, CLIENT_HEADER, SESSION_COOKIE, UserId} from '@deslop/runtime/shared/auth'

import {signInTarget} from './shared.ts'

import {AppSignIn, CallbackParams, GitHubOAuthState, SignInParams} from '#github/contract.ts'
import {GitHub, noAccess, ownerId} from '#github/server.ts'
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

// Where a sign-in sends the browser, with the session its cookie takes along, if any.
type FinishedSignIn = {
	readonly session: Option.Option<Redacted.Redacted>
	readonly state: GitHubOAuthState
	readonly target: string
}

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
	}
>()('@deslop/gateway/sign-ins/server/SignIns') {
	static readonly layer = Layer.effect(
		SignIns,
		Effect.gen(function* () {
			const github = yield* GitHub
			const sessions = yield* Sessions
			const owner = yield* ownerId
			const origins = yield* Origins
			const canonical = origins.app.origin
			const local = Option.isNone(origins.domain)
			const home = Option.match(origins.domain, {onNone: () => canonical, onSome: domain => domain.gateway.origin})
			function nativeCallback(app: AppSignIn['app'], answer: URLSearchParams) {
				return new URL(`/signed-in/${app}?${answer}`, canonical).href
			}
			function nextOf(query: URLSearchParams) {
				return pipe(
					signInTarget(query.get('next') ?? home, canonical, local ? 'local' : 'public'),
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
								if (UserId.make(`github:${profile.id}`) !== owner) return yield* noAccess
								const secret = yield* sessions.create({
									address: Option.fromNullishOr(headers[CLIENT_HEADER]),
									browser: headers['user-agent'] ?? 'Browser',
									name: profile.login
								})
								if (Option.isNone(pending.app)) {
									return {session: Option.some(Redacted.make(secret)), state, target: pending.next}
								}
								return {
									session: Option.none(),
									state,
									target: nativeCallback(pending.app.value.app, new URLSearchParams({session: secret}))
								}
							})
						),
						asAuthError('Cannot finish the sign-in'),
						// GitHub has spent the code by now, so the person lands where a new sign-in starts, told why this one failed.
						Effect.catchTag('AuthError', error =>
							Effect.succeed({
								session: Option.none(),
								state,
								target: Option.match(pending.app, {
									onNone: () => `${home}/?${new URLSearchParams({error: error.message, next: pending.next})}`,
									onSome: app => nativeCallback(app.app, new URLSearchParams({error: error.message}))
								})
							})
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
				})
			})
		})
	)
}
