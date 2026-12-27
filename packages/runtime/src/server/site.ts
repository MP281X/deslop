import {Effect, FileSystem, Layer, Option, Path, Schema, String, Struct, pipe} from 'effect'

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
import {layerHttp} from '#server/http.ts'
import {packageMetadata} from '#server/package.ts'
import {Strangers} from '#server/strangers.ts'
import {MANIFEST_PATH} from '#shared/schema.ts'

export function layerIcon(icon: string) {
	const response = Effect.succeed(
		HttpServerResponse.text(icon, {contentType: 'image/svg+xml', headers: {'cache-control': 'public, max-age=86400'}})
	)
	return layerHttp([route.public('GET', '/icon', response), route.public('GET', '/favicon.ico', response)])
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

// Whether an address asks for a page other than the home, which answers in its place. Read as typed: as a URL, `//` is none.
export function isStray(url: string) {
	return Option.isNone(String.match(url, /^\/+(?:index\.html)?(?:\?|$)/u))
}

// Where strangers come, such an address says that nothing is there, so no search engine lists it; people still land on the page.
const strayAddresses = HttpRouter.middleware(
	Effect.map(
		Strangers,
		strangers => app =>
			Effect.zipWith(HttpServerRequest.HttpServerRequest, app, (request, response) =>
				strangers &&
				response.status === 200 &&
				String.startsWith(response.headers['content-type'] ?? '', 'text/html') &&
				isStray(request.url)
					? HttpServerResponse.setStatus(response, 404)
					: response
			)
	)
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

export const layerWeb = Layer.unwrap(
	Effect.gen(function* () {
		const path = yield* Path.Path
		const client = path.join(import.meta.dirname, 'client')
		if (!(yield* (yield* FileSystem.FileSystem).exists(path.join(client, 'index.html')))) {
			return Layer.empty
		}
		const metadata = yield* packageMetadata
		const cacheControl = 'public, max-age=31536000, immutable'
		const site = yield* HttpStaticServer.make({cacheControl: 'no-cache', index: 'index.html', root: client, spa: true})
		const assets = yield* HttpStaticServer.make({cacheControl, index: undefined, root: client})
		const color = Option.flatMap(metadata.config.web, Struct.get('color'))
		return Layer.mergeAll(
			layerHttp([
				// Old registrations check their original script URL, even when the cached page cannot start.
				route.public(
					'GET',
					'/offline.js',
					Effect.succeed(
						HttpServerResponse.text(
							`self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil((async () => {
	await self.registration.unregister()
	for (const key of await caches.keys()) if (key.startsWith('deslop-static-')) await caches.delete(key)
})()))`,
							{contentType: 'text/javascript', headers: {'cache-control': 'no-store'}}
						)
					)
				),
				route.public(
					'GET',
					MANIFEST_PATH,
					Effect.succeed(
						HttpServerResponse.jsonUnsafe(
							{
								...(Option.isSome(color) && {background_color: color.value, theme_color: color.value}),
								display: 'standalone',
								// Only the tiled raster: an installed icon must be opaque, and /icon is transparent.
								icons: [{purpose: 'any', src: '/apple-touch-icon.png', type: 'image/png'}],
								id: '/',
								name: metadata.config.title,
								scope: '/',
								short_name: metadata.config.title,
								start_url: '/'
							},
							{contentType: 'application/manifest+json', headers: {'cache-control': 'no-cache'}}
						)
					)
				)
			]),
			Layer.provide(
				Layer.mergeAll(
					HttpRouter.add('GET', '/assets/*', fileAnswer(assets)),
					HttpRouter.add('GET', '/*', fileAnswer(site))
				),
				Layer.mergeAll(compressedFiles, strayAddresses)
			)
		)
	})
)
