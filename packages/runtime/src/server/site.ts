import {Array, Duration, Effect, FileSystem, Layer, Option, Path, Schema, String, pipe} from 'effect'

import {
	Headers,
	HttpMiddleware,
	HttpPlatform,
	HttpRouter,
	HttpServerRequest,
	HttpServerRespondable,
	HttpServerResponse,
	HttpStaticServer
} from 'effect/http'
import type {HttpServerError} from 'effect/http'

import {route} from '#server/auth.ts'
import {Callers} from '#server/callers.ts'
import {layerHttp} from '#server/http.ts'
import {Origins, cookieDomain} from '#server/origins.ts'
import {OpenTo} from '#server/strangers.ts'
import {GUEST_COOKIE, GuestCookie} from '#shared/auth.ts'

export function layerIcon(icon: string) {
	const response = Effect.succeed(
		HttpServerResponse.text(icon, {contentType: 'image/svg+xml', headers: {'cache-control': 'public, max-age=86400'}})
	)
	return layerHttp([route.guest('GET', '/icon', response), route.guest('GET', '/favicon.ico', response)])
}

// Tailscale Serve and a direct visit send what the app sends, so its files leave compressed, and Caddy passes them on as they are. Only the files: an answer or a live stream is never held back to be compressed. Every answer about a file, a 304 included, says it varies and carries a weak tag, because one file has several encodings. And no other site may frame one, since a device on the tailnet needs no cookie and could be made to press what it shows; the app itself may, as Safari holds a ticket's PDF to its page's own rule.
const compressedFiles = HttpRouter.middleware(
	Effect.map(
		HttpPlatform.HttpPlatform,
		platform => app =>
			Effect.map(app, response =>
				HttpServerResponse.setHeaders(response, {
					...pipe(
						response.headers,
						Headers.get('etag'),
						Option.match({onNone: () => ({}), onSome: tag => ({etag: String.startsWith(tag, 'W/') ? tag : `W/${tag}`})})
					),
					'content-security-policy': "frame-ancestors 'self'",
					vary: 'Accept-Encoding'
				})
			).pipe(HttpMiddleware.compression(), Effect.provideService(HttpPlatform.HttpPlatform, platform))
	)
).layer

// Whether an address asks for a page other than the home or a declared clean path, which answers in its place. Read as typed: as a URL, `//` is none.
export function isStray(url: string, pages: readonly `/${string}`[] = []) {
	if (Option.isSome(String.match(url, /^\/+(?:index\.html)?(?:\?|$)/u))) return false
	const normalized = pipe(
		url,
		String.split('?'),
		Array.head,
		Option.getOrElse(() => url),
		String.replace(/\/$/u, ''),
		String.toLowerCase
	)
	return !Array.some(pages, page => normalized === String.toLowerCase(page))
}

// How long a browser stays the same guest.
const GUEST_LEASE = Duration.days(365)

// Gives a browser the guest's cookie that every app on the domain reads.
export function setGuestCookie(response: HttpServerResponse.HttpServerResponse, cookie: string, domain: string) {
	return HttpServerResponse.setCookieUnsafe(response, GUEST_COOKIE, cookie, {
		domain,
		httpOnly: true,
		maxAge: GUEST_LEASE,
		path: '/',
		sameSite: 'lax',
		secure: true
	})
}

// A page gives a browser that has no cookie yet a guest's, before its first call, whichever app it opens first. Without Gateway it opens all the same, and the guest is new on each visit.
const guestCookies = HttpRouter.middleware(
	Effect.gen(function* () {
		const callers = yield* Callers
		const domain = cookieDomain(yield* Origins)
		return app =>
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				const response = yield* app
				if (Option.isNone(domain)) return response
				// A page the browser still has is a page too.
				if (response.status !== 304 && !String.startsWith(response.headers['content-type'] ?? '', 'text/html')) {
					return response
				}
				if (Schema.is(GuestCookie)(request.cookies[GUEST_COOKIE])) return response
				const cookie = yield* Effect.option(callers.invite)
				if (Option.isNone(cookie)) return response
				// Kept by nothing on the way, or two browsers would be one guest.
				return setGuestCookie(
					HttpServerResponse.setHeader(response, 'cache-control', 'no-store'),
					cookie.value,
					domain.value
				)
			})
	})
).layer

// The disk refuses a name too long for any file, and one inside a file: nothing is there. Any other trouble is the app's own failure.
export function fileAnswer<R>(
	file: Effect.Effect<HttpServerResponse.HttpServerResponse, HttpServerError.HttpServerError, R>
) {
	return Effect.catchTag(file, 'HttpServerError', error =>
		Schema.is(
			Schema.Struct({
				cause: Schema.Struct({cause: Schema.Struct({code: Schema.Literals(['ENAMETOOLONG', 'ENOTDIR'])})})
			})
		)(error)
			? Effect.succeed(HttpServerResponse.empty({status: 404}))
			: HttpServerRespondable.toResponse(error)
	)
}

export function layerWeb(pages: readonly `/${string}`[] = []) {
	return Layer.unwrap(
		Effect.gen(function* () {
			const path = yield* Path.Path
			const client = path.join(import.meta.dirname, 'client')
			if (!(yield* (yield* FileSystem.FileSystem).exists(path.join(client, 'index.html')))) {
				return Layer.empty
			}
			const cacheControl = 'public, max-age=31536000, immutable'
			const site = yield* HttpStaticServer.make({
				cacheControl: 'no-cache',
				index: 'index.html',
				root: client,
				spa: true
			})
			const assets = yield* HttpStaticServer.make({cacheControl, index: undefined, root: client})
			// Where strangers come, an undeclared address says that nothing is there, so no search engine lists it; people still land on the page.
			const strayAddresses = HttpRouter.middleware(
				Effect.map(
					OpenTo,
					open => app =>
						Effect.zipWith(HttpServerRequest.HttpServerRequest, app, (request, response) =>
							open === 'guest' &&
							response.status === 200 &&
							String.startsWith(response.headers['content-type'] ?? '', 'text/html') &&
							isStray(request.url, pages)
								? HttpServerResponse.setStatus(response, 404)
								: response
						)
				)
			).layer
			const cleanPages = Array.map(pages, cleanPath =>
				HttpRouter.add(
					'GET',
					cleanPath,
					fileAnswer(
						Effect.flatMap(HttpServerRequest.HttpServerRequest, request =>
							Effect.provideService(
								site,
								HttpServerRequest.HttpServerRequest,
								request.modify({url: `${cleanPath}.html`})
							)
						)
					)
				)
			)
			return Layer.provide(
				Layer.mergeAll(
					HttpRouter.add('GET', '/assets/*', fileAnswer(assets)),
					...cleanPages,
					HttpRouter.add('GET', '/*', fileAnswer(site))
				),
				Layer.mergeAll(compressedFiles, guestCookies, strayAddresses)
			)
		})
	)
}
