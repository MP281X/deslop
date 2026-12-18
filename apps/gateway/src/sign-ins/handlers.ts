import {Array, Effect, Option, Redacted, pipe} from 'effect'

import {HttpServerRequest, HttpServerResponse} from 'effect/http'
import type {View} from 'effect/ui'

import type {PaneLeaf} from '@deslop/components/model'
import {problemScreen} from '@deslop/components/shell'
import {webComponents} from '@deslop/components/web/components'
import type {WebHost} from '@deslop/components/web/page'
import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {renderMcp, stylesheet} from '@deslop/runtime/server/mcp-app'
import {Origins} from '@deslop/runtime/server/origins'
import {SESSION_COOKIE} from '@deslop/runtime/shared/auth'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'
import {parentDomain} from '@deslop/runtime/shared/identity'

import {SignIns, loginCookie} from './server.ts'

import {AppSignIn} from '#github/contract.ts'
import {authResponse} from '#identity/handlers.ts'
import {WAITING_TITLE} from '#identity/shared.ts'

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
		const css = yield* stylesheet
		// The page a sign-in for another app waits on: the app's own waiting screen, in the same words; it asks again every 5 s.
		const waitingPage = Effect.fnUntraced(function* (options: {readonly unavailable: boolean}) {
			const rendered = yield* renderMcp(h =>
				problemScreen<WebHost, PaneLeaf<View.Input<never>>, View.Content<never>>(
					h,
					webComponents<never>(),
					options.unavailable
						? {cause: 'Retrying…', kind: 'failure', title: 'Couldn’t check your sign-in'}
						: {kind: 'waiting', title: WAITING_TITLE}
				)
			)
			return HttpServerResponse.html(`<!doctype html>
<html lang="en" data-design="house"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><meta http-equiv="refresh" content="5"><title>Sign in</title>
<style>${css}</style></head><body>${rendered.html}</body></html>`)
		})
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
						const response = HttpServerResponse.redirect(result.target)
						if (Option.isSome(result.waiting)) {
							return HttpServerResponse.setCookieUnsafe(response, loginCookie(result.state), result.waiting.value, {
								...COOKIE,
								maxAge: '10 minutes'
							})
						}
						return pipe(
							result.session,
							Option.match({
								onNone: () => response,
								onSome: secret =>
									HttpServerResponse.setCookieUnsafe(response, SESSION_COOKIE, Redacted.value(secret), sessionCookie)
							}),
							HttpServerResponse.expireCookieUnsafe(loginCookie(result.state), COOKIE)
						)
					})
				)
			),
			route.public(
				'GET',
				'/auth/github/wait',
				authResponse(
					Effect.gen(function* () {
						const request = yield* HttpServerRequest.HttpServerRequest
						const finished = yield* signIns.wait(new URL(request.url, origins.app.origin).searchParams, request.headers)
						if (Option.isNone(finished)) return yield* waitingPage({unavailable: false})
						return HttpServerResponse.expireCookieUnsafe(
							HttpServerResponse.redirect(finished.value.target),
							loginCookie(finished.value.state),
							COOKIE
						)
					}).pipe(
						Effect.catchReason('AuthError', 'Unavailable', () => waitingPage({unavailable: true})),
						Effect.map(HttpServerResponse.setHeader('referrer-policy', 'no-referrer'))
					)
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
