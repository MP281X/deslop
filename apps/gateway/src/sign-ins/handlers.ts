import {Array, Effect, Option, Redacted} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {Origins} from '@deslop/runtime/server/origins'
import {SESSION_COOKIE} from '@deslop/runtime/shared/auth'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'

import {SignIns, loginCookie} from './server.ts'
import {parentDomain} from './shared.ts'

import {AppSignIn} from '#github/contract.ts'
import {authResponse} from '#identity/handlers.ts'

const COOKIE = {httpOnly: true, path: '/', sameSite: 'lax', secure: true} as const

const association = {
	webcredentials: {
		apps: Array.flatMap(AppSignIn.fields.app.literals, app => {
			const ids = bundleIds(app)
			return Array.map([ids.release, ids.dev], id => `99K7MQUK7F.${id}`)
		})
	}
}

export const signInsHttp = layerHttp(
	Effect.gen(function* () {
		const signIns = yield* SignIns
		const origins = yield* Origins
		const sessionCookie = {
			...COOKIE,
			...(Option.isNone(origins.domain) ? {} : {domain: parentDomain(origins.app.origin)}),
			maxAge: '365 days' as const
		}
		return [
			route.public(
				'GET',
				'/.well-known/apple-app-site-association',
				Effect.succeed(HttpServerResponse.jsonUnsafe(association))
			),
			route.public(
				'GET',
				'/sign-in',
				authResponse(
					Effect.gen(function* () {
						const started = yield* signIns.start(
							new URL((yield* HttpServerRequest.HttpServerRequest).url, origins.app.origin).searchParams
						)
						return HttpServerResponse.setCookieUnsafe(
							HttpServerResponse.redirect(started.url),
							loginCookie(started.state),
							started.sealed,
							{...COOKIE, maxAge: '10 minutes'}
						)
					})
				)
			),
			route.public(
				'GET',
				'/auth/github/callback',
				authResponse(
					Effect.gen(function* () {
						const request = yield* HttpServerRequest.HttpServerRequest
						const result = yield* signIns.finish(new URL(request.url, origins.app.origin).searchParams, request.headers)
						const response = HttpServerResponse.expireCookieUnsafe(
							HttpServerResponse.redirect(result.target),
							loginCookie(result.state),
							COOKIE
						)
						if (Option.isNone(result.session)) return response
						return HttpServerResponse.setCookieUnsafe(
							response,
							SESSION_COOKIE,
							Redacted.value(result.session.value),
							sessionCookie
						)
					})
				)
			),
			route.public(
				'POST',
				'/sign-out',
				authResponse(
					Effect.gen(function* () {
						const request = yield* HttpServerRequest.HttpServerRequest
						return HttpServerResponse.expireCookieUnsafe(
							HttpServerResponse.redirect(
								yield* signIns.signOut(new URL(request.url, origins.app.origin).searchParams, request.headers),
								{status: 303}
							),
							SESSION_COOKIE,
							sessionCookie
						)
					})
				)
			)
		]
	})
)
