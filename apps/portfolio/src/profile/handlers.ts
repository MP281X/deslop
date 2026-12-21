import {Array, Effect, FileSystem, Path, Stream, String, pipe} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {drawPublicWeb} from '@deslop/components/web/portfolio'
import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'

import {CvDocument} from '#cv/view.ts'
import {ProfilePage} from '#presence/view.ts'

// The root as the build writes it, before a page is drawn in it.
const EMPTY_ROOT = '<div id="root" class="portfolio-shell"></div>'

// A page drawn once as the server starts, into the document the build made for it, so it reads and prints before any script arrives; the browser then takes it over in place.
const servedPage = Effect.fnUntraced(function* (
	path: `/${string}`,
	file: string,
	drawing: Effect.Effect<{html: string; state: string}>
) {
	const page = yield* drawing
	const html = pipe(
		yield* (yield* FileSystem.FileSystem).readFileString((yield* Path.Path).join(import.meta.dirname, 'client', file)),
		String.split(EMPTY_ROOT),
		Array.join(
			`<div id="root" class="portfolio-shell">${page.html}</div><script type="application/json" id="portfolio-state" data-path="${path}">${page.state}</script>`
		)
	)
	return route.public(
		'GET',
		path,
		Effect.succeed(
			HttpServerResponse.text(html, {contentType: 'text/html; charset=utf-8', headers: {'cache-control': 'no-cache'}})
		)
	)
})

// Nothing moves, prints or reports on the server: the browser brings the page's own readings.
export const pages = layerHttp(
	Effect.all(
		[
			servedPage(
				'/',
				'index.html',
				drawPublicWeb(
					elements =>
						ProfilePage(elements, {
							motion: Stream.empty,
							pointer: Stream.empty,
							viewport: () => ({height: 0, width: 0}),
							visit: Stream.empty
						}),
					{}
				)
			),
			servedPage(
				'/cv',
				'cv.html',
				drawPublicWeb(elements => CvDocument(elements, {beacon: Stream.empty, print: Effect.void}), {})
			)
		],
		{concurrency: 'unbounded'}
	)
)
