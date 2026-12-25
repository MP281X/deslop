import {Array, Effect, FileSystem, Path, Stream, String, pipe} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {drawPublicWeb} from '@deslop/components/web/page'
import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'

import {CvDocument} from '#cv/view.ts'
import {ProfilePage} from '#presence/view.ts'
import {ProfileScreen} from '#profile/shared.ts'

// The root as the build writes it, before a page is drawn in it.
const EMPTY_ROOT = '<div id="root" class="portfolio-shell"></div>'

// A page drawn at most once an hour, so its year stays true, into the document the build made, so it reads and prints before any script arrives; the browser then takes it over in place. Its head tells a search engine, and wherever its address is shared, what it is.
const servedPage = Effect.fnUntraced(function* (
	paths: readonly [`/${string}`, ...`/${string}`[]],
	head: {readonly shared: string; readonly summary: string; readonly title: string},
	drawing: Effect.Effect<{html: string; state: string}>
) {
	const template = yield* (yield* FileSystem.FileSystem).readFileString(
		(yield* Path.Path).join(import.meta.dirname, 'client/index.html')
	)
	const response = yield* drawing.pipe(
		Effect.map(page =>
			HttpServerResponse.text(
				pipe(
					template,
					String.replace(
						'<!--head-->',
						`<title>${head.title}</title>
		<meta name="author" content="${ProfileScreen.name}" />
		<meta name="description" content="${head.summary}" />
		<meta property="og:type" content="profile" />
		<meta property="og:title" content="${head.shared}" />
		<meta property="og:description" content="${head.summary}" />
		<meta property="og:url" content="https://${ProfileScreen.profile.portfolio}${paths[0]}" />`
					),
					String.split(EMPTY_ROOT),
					Array.join(
						`<div id="root" class="portfolio-shell">${page.html}</div><script type="application/json" id="portfolio-state" data-path="${paths[0]}">${page.state}</script>`
					)
				),
				{contentType: 'text/html; charset=utf-8', headers: {'cache-control': 'no-cache'}}
			)
		),
		Effect.cachedWithTTL('1 hour')
	)
	return Array.map(paths, path => route.public('GET', path, response))
})

const SUMMARY = `${ProfileScreen.profile.title}. ${ProfileScreen.summary}`

// Nothing moves on the server: the browser brings the page's own readings.
export const pages = layerHttp(
	Effect.map(
		Effect.all(
			[
				servedPage(
					// The offline shell keeps the profile under its file's own address, so a visitor without a connection opens a drawn page too.
					['/', '/index.html'],
					{shared: ProfileScreen.name, summary: SUMMARY, title: ProfileScreen.documentTitle},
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
					{
						shared: ProfileScreen.cvTitle,
						summary: `${ProfileScreen.cvTitle}: ${SUMMARY}`,
						title: ProfileScreen.cvTitle
					},
					drawPublicWeb(elements => CvDocument(elements, {beacon: Stream.empty}))
				)
			],
			{concurrency: 'unbounded'}
		),
		Array.flatten
	)
)
