import {Array, Boolean, Config, Effect, Function, Option, pipe} from 'effect'

import {HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {palettes, styles} from '@deslop/components/styles'
import {localAuth} from '@deslop/runtime/server/auth'
import {SESSION_COOKIE} from '@deslop/runtime/shared/auth'

import {SignIns, loginCookie} from './server.ts'
import {parentDomain} from './shared.ts'

import {AppSignIn} from '#github/contract.ts'
import {authResponse} from '#identity/handlers.ts'

const COOKIE = {httpOnly: true, path: '/', sameSite: 'lax', secure: true} as const

function waitingPage(unavailable: boolean) {
	const text = Boolean.match(unavailable, {
		onFalse: Function.constant('Waiting for an admin'),
		onTrue: Function.constant('Couldn’t check your sign-in. Retrying…')
	})
	return HttpServerResponse.html(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="${palettes.light.canvas}">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="${palettes.dark.canvas}">
<meta http-equiv="refresh" content="5"><title>Auth</title></head>
<body style="display:grid;place-items:center;min-height:100dvh;margin:0;
background:light-dark(${palettes.light.canvas},${palettes.dark.canvas});color:light-dark(${palettes.light.secondary},${palettes.dark.secondary});
font:${styles.line.fontSize}px/${styles.line.lineHeight}px system-ui"><p role="status">${text}</p></body></html>`)
}

const association = {
	webcredentials: {
		apps: Array.flatMap(AppSignIn.fields.app.literals, slug =>
			Array.map(['', '.dev'], suffix => `99K7MQUK7F.xyz.mp281x.${slug}${suffix}`)
		)
	}
}

export const signInsHttp = HttpRouter.use(router =>
	Effect.gen(function* () {
		const signIns = yield* SignIns
		const canonical = yield* Config.String('APP_URL')
		const sessionCookie = {
			...COOKIE,
			...Boolean.match(yield* localAuth, {onFalse: () => ({domain: parentDomain(canonical)}), onTrue: () => ({})}),
			maxAge: '365 days' as const
		}
		yield* router.add(
			'GET',
			'/.well-known/apple-app-site-association',
			Effect.succeed(HttpServerResponse.jsonUnsafe(association))
		)
		yield* router.add(
			'GET',
			'/sign-in',
			authResponse(
				Effect.gen(function* () {
					const started = yield* signIns.start(
						new URL((yield* HttpServerRequest.HttpServerRequest).url, canonical).searchParams
					)
					return HttpServerResponse.setCookieUnsafe(
						HttpServerResponse.redirect(started.url),
						loginCookie(started.state),
						started.sealed,
						{...COOKIE, maxAge: '10 minutes'}
					)
				})
			)
		)
		yield* router.add(
			'GET',
			'/auth/github/callback',
			authResponse(
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					const result = yield* signIns.finish(new URL(request.url, canonical).searchParams, request.headers)
					const response = HttpServerResponse.redirect(result.target)
					if (result.waiting !== undefined) {
						return HttpServerResponse.setCookieUnsafe(response, loginCookie(result.state), result.waiting, {
							...COOKIE,
							maxAge: '10 minutes'
						})
					}
					return pipe(
						response,
						reply =>
							Option.match(result.session, {
								onNone: () => reply,
								onSome: secret => HttpServerResponse.setCookieUnsafe(reply, SESSION_COOKIE, secret, sessionCookie)
							}),
						HttpServerResponse.expireCookieUnsafe(loginCookie(result.state), COOKIE)
					)
				})
			)
		)
		yield* router.add(
			'GET',
			'/auth/github/wait',
			authResponse(
				pipe(
					Effect.gen(function* () {
						const request = yield* HttpServerRequest.HttpServerRequest
						return Option.match(yield* signIns.wait(new URL(request.url, canonical).searchParams, request.headers), {
							onNone: () => waitingPage(false),
							onSome: finished =>
								HttpServerResponse.expireCookieUnsafe(
									HttpServerResponse.redirect(finished.target),
									loginCookie(finished.state),
									COOKIE
								)
						})
					}),
					Effect.catchIf(
						error => error.error === 'temporarily_unavailable',
						() => Effect.succeed(waitingPage(true))
					),
					Effect.map(HttpServerResponse.setHeader('referrer-policy', 'no-referrer'))
				)
			)
		)
		yield* router.add(
			'POST',
			'/sign-out',
			authResponse(
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					return HttpServerResponse.expireCookieUnsafe(
						HttpServerResponse.redirect(
							yield* signIns.signOut(new URL(request.url, canonical).searchParams, request.headers),
							{status: 303}
						),
						SESSION_COOKIE,
						sessionCookie
					)
				})
			)
		)
	})
)
