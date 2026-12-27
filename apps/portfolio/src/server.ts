import {ByteSize, Effect, FileSystem, Layer} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerHttp} from '@deslop/runtime/server/http'
import {layerRpc} from '@deslop/runtime/server/rpc'

import icon from './icon.svg'

import {PresenceRpcs} from '#presence/contract.ts'
import {Guests, Presence} from '#presence/server.ts'
import {ProfileScreen} from '#profile/shared.ts'

const pages = layerHttp(
	Effect.gen(function* () {
		const cv = yield* (yield* FileSystem.FileSystem).readFileString(`${import.meta.dirname}/client/cv.html`)
		return [
			route.public(
				'GET',
				ProfileScreen.cvPath,
				Effect.succeed(
					HttpServerResponse.text(cv, {contentType: 'text/html; charset=utf-8', headers: {'cache-control': 'no-cache'}})
				)
			)
		]
	})
)

runApp({
	icon,
	// Anyone may open the room's socket, and its largest frame, a join, is a few hundred bytes.
	maxFrameSize: ByteSize.kibibytes(4),
	routes: layerRpc({
		disableTracing: true,
		group: PresenceRpcs,
		handlers: PresenceRpcs.toLayer(
			Effect.gen(function* () {
				const presence = yield* Presence
				const guests = yield* Guests
				return PresenceRpcs.of({
					'presence.join': (payload, options) => presence.join(payload, options.client.id, guests.who(options.headers)),
					'presence.move': (payload, options) => presence.move(payload, options.client.id)
				})
			})
		)
	}).pipe(Layer.provide(Guests.layer), Layer.provide(Presence.layer), Layer.merge(pages)),
	store: false,
	strangers: true
})
