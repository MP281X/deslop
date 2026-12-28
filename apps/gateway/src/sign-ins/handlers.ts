import {Array, Effect, Option, Redacted} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {Origins} from '@deslop/runtime/server/origins'
import {
	SESSION_COOKIE,
	SIGNED_IN_COOKIE,
	SIGNED_OUT_COOKIE,
	parentDomain,
	signedCookie
} from '@deslop/runtime/shared/auth'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'

import {SignIns, loginCookie} from './server.ts'

import {SignInApp} from '#github/contract.ts'
import {authResponse} from '#identity/handlers.ts'

const COOKIE = {httpOnly: true, path: '/', sameSite: 'lax', secure: true} as const

const association = {
	webcredentials: {
		apps: Array.flatMap(SignInApp.literals, app => {
			const ids = bundleIds(app)
			return Array.map([ids.release, ids.dev], id => `99K7MQUK7F.${id}`)
		})
	}
}

export const signInsHttp = layerHttp(
	Effect.gen(function* () {
		const signIns = yield* SignIns
		const origins = yield* Origins
		const signed = signedCookie(origins.app.origin)
		const asked = Effect.map(HttpServerRequest.HttpServerRequest, request => ({
			headers: request.headers,
			query: new URL(request.url, origins.app.origin).searchParams
		}))
		const home = HttpServerResponse.redirect(origins.app.origin, {status: 303})
		const sessionCookie = {...COOKIE, domain: parentDomain(origins.app.origin), maxAge: '365 days' as const}
		return [
			route.guest(
				'GET',
				'/.well-known/apple-app-site-association',
				Effect.succeed(HttpServerResponse.jsonUnsafe(association))
			),
			route.guest(
				'GET',
				'/sign-in',
				authResponse(
					Effect.gen(function* () {
						const started = yield* signIns.start((yield* asked).query)
						return HttpServerResponse.setCookieUnsafe(
							HttpServerResponse.redirect(started.url),
							loginCookie(started.state),
							started.sealed,
							{...COOKIE, maxAge: '10 minutes'}
						)
					})
				)
			),
			route.guest(
				'GET',
				'/auth/github/callback',
				authResponse(
					Effect.gen(function* () {
						const request = yield* asked
						const finished = yield* Effect.option(signIns.finish(request.query, request.headers))
						// Opened again, or in another browser: the page says who is signed in, and its address holds nothing.
						if (Option.isNone(finished)) return home
						const response = HttpServerResponse.expireCookieUnsafe(
							HttpServerResponse.redirect(finished.value.target),
							loginCookie(finished.value.state),
							COOKIE
						)
						if (Option.isNone(finished.value.session)) return response
						return HttpServerResponse.setCookiesUnsafe(response, [
							[SESSION_COOKIE, Redacted.value(finished.value.session.value.secret), sessionCookie],
							[SIGNED_IN_COOKIE, finished.value.session.value.userId, signed],
							[SIGNED_OUT_COOKIE, '', {...signed, maxAge: 0}]
						])
					})
				)
			),
			// The end of an app's sign-in, which iOS hands to the app and never asks for. A browser that opened the app's link itself comes here, and leaves without the session in its address or history.
			route.guest(
				'GET',
				'/signed-in/:app',
				authResponse(
					Effect.gen(function* () {
						yield* signIns.spend((yield* asked).query)
						return home
					})
				)
			),
			route.guest(
				'POST',
				'/sign-out',
				authResponse(
					Effect.gen(function* () {
						const request = yield* asked
						const next = yield* signIns.signOut(request.query, request.headers)
						return HttpServerResponse.redirect(next, {status: 303}).pipe(
							HttpServerResponse.expireCookieUnsafe(SESSION_COOKIE, sessionCookie),
							HttpServerResponse.expireCookieUnsafe(SIGNED_IN_COOKIE, signed),
							HttpServerResponse.setCookieUnsafe(SIGNED_OUT_COOKIE, '1', signed)
						)
					})
				)
			)
		]
	})
)
