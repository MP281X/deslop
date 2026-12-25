import {Array, Effect, FileSystem, Path, Stream, String, pipe} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {drawPublicWeb} from '@deslop/components/web/page'
import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'

import {CvDocument} from '#cv/view.ts'
import {ProfilePage} from '#presence/view.ts'

// The root as the build writes it, before a page is drawn in it.
const EMPTY_ROOT = '<div id="root" class="portfolio-shell"></div>'

// A page drawn at most once an hour, so its year stays true, into the document the build made for it, so it reads and prints before any script arrives; the browser then takes it over in place.
const servedPage = Effect.fnUntraced(function* (
	paths: readonly [`/${string}`, ...`/${string}`[]],
	file: string,
	drawing: Effect.Effect<{html: string; state: string}>
) {
	const template = yield* (yield* FileSystem.FileSystem).readFileString(
		(yield* Path.Path).join(import.meta.dirname, 'client', file)
	)
	const response = yield* drawing.pipe(
		Effect.map(page => {
			const drawn = `<div id="root" class="portfolio-shell">${page.html}</div><script type="application/json" id="portfolio-state" data-path="${paths[0]}">${page.state}</script>`
			return HttpServerResponse.text(pipe(template, String.split(EMPTY_ROOT), Array.join(drawn)), {
				contentType: 'text/html; charset=utf-8',
				headers: {'cache-control': 'no-cache'}
			})
		}),
		Effect.cachedWithTTL('1 hour')
	)
	return Array.map(paths, path => route.public('GET', path, response))
})

// Nothing moves on the server: the browser brings the page's own readings.
export const pages = layerHttp(
	Effect.map(
		Effect.all(
			[
				servedPage(
					// The offline shell keeps the profile under its file's own address, so a visitor without a connection opens a drawn page too.
					['/', '/index.html'],
					'index.html',
					drawPublicWeb(elements =>
						ProfilePage(elements, {
							commits: [],
							motion: Stream.empty,
							pointer: Stream.empty,
							resizes: Stream.empty,
							viewport: () => ({height: 0, width: 0})
						})
					)
				),
				servedPage(
					['/cv'],
					'cv.html',
					drawPublicWeb(elements => CvDocument(elements, {beacon: Stream.empty}))
				)
			],
			{concurrency: 'unbounded'}
		),
		Array.flatten
	)
)
