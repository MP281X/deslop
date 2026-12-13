import {ByteSize, Effect, FileSystem, Layer, Path} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerHttp, layerRpc} from '@deslop/runtime/server/http'

import icon from './web/icon.svg'

import {PresenceRpcs} from '#presence/contract.ts'
import {PresenceHandlers} from '#presence/handlers.ts'
import {visitorNotifications} from '#presence/notifications.ts'
import {Presence} from '#presence/server.ts'

// The CV's own document, built beside the profile's so link previews and no-script readers see it.
const cvPage = layerHttp(
	Effect.gen(function* () {
		const html = yield* (yield* FileSystem.FileSystem).readFileString(
			(yield* Path.Path).join(import.meta.dirname, 'client', 'cv.html')
		)
		return [
			route.public(
				'GET',
				'/cv',
				Effect.succeed(
					HttpServerResponse.text(html, {
						contentType: 'text/html; charset=utf-8',
						headers: {'cache-control': 'no-cache'}
					})
				)
			)
		]
	})
)

runApp({
	icon,
	// Anyone may open the room's socket, and its largest frame, a join, is a few hundred bytes.
	maxFrameSize: ByteSize.kibibytes(4),
	routes: layerRpc({disableTracing: true, group: PresenceRpcs, handlers: PresenceHandlers}).pipe(
		Layer.merge(visitorNotifications),
		Layer.provide(Presence.layer),
		Layer.merge(cvPage)
	)
})
