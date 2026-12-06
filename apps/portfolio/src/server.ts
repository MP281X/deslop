import {fileURLToPath} from 'node:url'

import {ByteSize, Effect, FileSystem, Layer, pipe} from 'effect'

import {HttpRouter, HttpServerResponse} from 'effect/http'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'

import icon from './web/icon.svg'

import {PresenceRpcs} from '#presence/contract.ts'
import {PresenceHandlers} from '#presence/handlers.ts'
import {Presence} from '#presence/server.ts'

// The CV's own document, built beside the profile's so link previews and no-script readers see it.
const cvPage = HttpRouter.use(router =>
	Effect.gen(function* () {
		const html = yield* (yield* FileSystem.FileSystem).readFileString(
			fileURLToPath(new URL('./client/cv.html', import.meta.url))
		)
		yield* router.add(
			'GET',
			'/cv',
			HttpServerResponse.text(html, {contentType: 'text/html; charset=utf-8', headers: {'cache-control': 'no-cache'}})
		)
	})
)

runApp({
	icon,
	// Anyone may open the room's socket, and its largest frame, a join, is a few hundred bytes.
	maxFrameSize: ByteSize.kibibytes(4),
	routes: pipe(
		layerRpc({disableTracing: true, group: PresenceRpcs, handlers: PresenceHandlers}),
		Layer.provide(Presence.layer),
		Layer.merge(cvPage)
	),
	store: false
})
