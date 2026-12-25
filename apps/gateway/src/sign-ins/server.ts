import {Context, Effect, Layer, Option, Redacted, Result, Schema, String, pipe} from 'effect'

import {Cookies} from 'effect/http'
import type {Headers} from 'effect/http'

import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, CLIENT_HEADER, SESSION_COOKIE, UserId} from '@deslop/runtime/shared/auth'

import {signInTarget} from './shared.ts'

import {GitHubOAuthState, SignInApp, SignInParams} from '#github/contract.ts'
import {GitHub, noAccess, ownerId} from '#github/server.ts'
import {Sessions} from '#sessions/server.ts'

function invalid(cause: unknown) {
	return AuthError.make({cause: Option.some(cause), message: 'Invalid GitHub callback', reason: 'Refused'})
}
export function loginCookie(state: string) {
	return `__Host-login-${state}`
}

function sealedBy(headers: Headers.Headers, state: GitHubOAuthState) {
	return Cookies.parseHeader(headers['cookie'] ?? '')[loginCookie(state)] ?? ''
}

export class SignIns extends Context.Service<SignIns>()('@deslop/gateway/sign-ins/server/SignIns', {
	make: Effect.gen(function* () {
		const github = yield* GitHub
		const sessions = yield* Sessions
		const owner = yield* ownerId
		const canonical = (yield* Origins).app.origin
		function nextOf(query: URLSearchParams) {
			return Effect.fromOption(signInTarget(query.get('next') ?? canonical, canonical), () =>
				AuthError.make({message: 'Invalid return URL', reason: 'Refused'})
			)
		}
		return {
			// Where a sign-in sends the browser, with the session its cookie takes along, if any.
			finish: Effect.fn('SignIns.finish')(function* (query: URLSearchParams, headers: Headers.Headers) {
				const state = yield* Effect.mapError(Schema.decodeUnknownEffect(GitHubOAuthState)(query.get('state')), invalid)
				const pending = yield* github.resume(state, sealedBy(headers, state))
				// Only a flow this browser started hears why GitHub ended it; a callback that matches none is refused above.
				const signed = yield* pipe(
					Effect.gen(function* () {
						if (query.has('error')) {
							return yield* AuthError.make({message: 'GitHub sign-in was cancelled', reason: 'Refused'})
						}
						const code = yield* Effect.mapError(
							Schema.decodeUnknownEffect(Schema.NonEmptyString)(query.get('code')),
							invalid
						)
						const profile = yield* github.finish(code, pending)
						if (UserId.make(`github:${profile.id}`) !== owner) return yield* noAccess
						return yield* sessions.create({
							address: Option.fromNullishOr(headers[CLIENT_HEADER]),
							browser: headers['user-agent'] ?? 'Browser',
							name: profile.login,
							unclaimed: Option.isSome(pending.app)
						})
					}),
					asAuthError('Cannot finish the sign-in'),
					Effect.result
				)
				if (Option.isSome(pending.app)) {
					const answer = Result.isSuccess(signed) ? {session: signed.success} : {error: signed.failure.message}
					const target = `${canonical}/signed-in/${pending.app.value}?${new URLSearchParams(answer)}`
					return {session: Option.none(), state, target}
				}
				if (Result.isSuccess(signed)) {
					return {session: Option.some(Redacted.make(signed.success)), state, target: pending.next}
				}
				// GitHub has spent the code by now, so the person lands where a new sign-in starts, told why this one failed.
				const failed = new URLSearchParams({error: signed.failure.message, next: pending.next})
				return {session: Option.none(), state, target: `${canonical}/?${failed}`}
			}),
			signOut: Effect.fn('SignIns.signOut')(function* (query: URLSearchParams, headers: Headers.Headers) {
				if (headers['origin'] !== canonical) {
					return yield* AuthError.make({message: 'Invalid sign-out origin; no changes committed', reason: 'Refused'})
				}
				const next = yield* nextOf(query)
				const secret = Cookies.parseHeader(headers['cookie'] ?? '')[SESSION_COOKIE] ?? ''
				if (!String.isEmpty(secret)) yield* sessions.forget(secret)
				return next
			}),
			// Ends the session of an app's link that a browser asked for: whoever reads the address later, in the history or on the way, has nothing.
			spend: Effect.fn('SignIns.spend')(function* (query: URLSearchParams) {
				const secret = query.get('session') ?? ''
				if (!String.isEmpty(secret)) yield* sessions.forget(secret)
			}),
			start: Effect.fn('SignIns.start')(function* (query: URLSearchParams) {
				const app = yield* pipe(
					Option.fromNullOr(query.get('app')),
					Option.map(Schema.decodeUnknownEffect(SignInApp)),
					Effect.transposeOption,
					Effect.mapError(cause =>
						AuthError.make({cause: Option.some(cause), message: 'Invalid app sign-in', reason: 'Refused'})
					)
				)
				return yield* github.start(
					SignInParams.make({
						app,
						next: yield* Option.match(app, {onNone: () => nextOf(query), onSome: () => Effect.succeed(canonical)})
					})
				)
			})
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
