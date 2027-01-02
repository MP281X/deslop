import {Context, Effect, Layer, Option, Redacted, Result, Schema, String, pipe} from 'effect'

import {Cookies} from 'effect/http'
import type {Headers} from 'effect/http'

import {networksOf} from '@deslop/runtime/server/auth'
import {identifyRequestOf} from '@deslop/runtime/server/callers'
import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, CLIENT_HEADER, SESSION_COOKIE, UserId} from '@deslop/runtime/shared/auth'

import {signInTarget} from './shared.ts'

import {GitHubOAuthState, SignInApp, SignInParams} from '#github/contract.ts'
import {GitHub, ownerId} from '#github/server.ts'
import {Guests} from '#guests/server.ts'
import {browserMark} from '#impersonations/contract.ts'
import {People} from '#people/server.ts'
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
		const people = yield* People
		const sessions = yield* Sessions
		const guests = yield* Guests
		const owner = yield* ownerId
		const canonical = (yield* Origins).app.origin
		const browserOf = Effect.fnUntraced(function* (headers: Headers.Headers) {
			const cookie = identifyRequestOf('gateway', headers, 'use').guest
			if (Option.isNone(cookie)) return Option.none()
			return Option.map(yield* guests.nameOf(Redacted.value(cookie.value)), browserMark)
		})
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
						const userId = UserId.make(`github:${profile.id}`)
						// Anyone else asks by signing in, and is known by that session once the admin approves them.
						if (userId !== owner) {
							yield* people.ask({id: userId, name: profile.login, networks: networksOf(headers)})
						}
						const secret = yield* sessions.create({
							// Where from is only ever kept of the admin's own browsers.
							address: userId === owner ? Option.fromNullishOr(headers[CLIENT_HEADER]) : Option.none(),
							browser: headers['user-agent'] ?? 'Browser',
							// An iPhone app signs in through its phone's browser, whose cookie says that they are on one device.
							mark: yield* userId === owner ? browserOf(headers) : Effect.succeedNone,
							name: profile.login,
							unclaimed: Option.isSome(pending.app),
							userId
						})
						return {secret, userId}
					}),
					asAuthError('Cannot finish the sign-in'),
					Effect.result
				)
				if (Option.isSome(pending.app)) {
					const answer = Result.isSuccess(signed) ? {session: signed.success.secret} : {error: signed.failure.message}
					const target = `${canonical}/signed-in/${pending.app.value}?${new URLSearchParams(answer)}`
					return {session: Option.none(), state, target}
				}
				if (Result.isSuccess(signed)) {
					return {
						session: Option.some({...signed.success, secret: Redacted.make(signed.success.secret)}),
						state,
						target: pending.next
					}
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
