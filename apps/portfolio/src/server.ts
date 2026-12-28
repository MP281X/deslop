import {ByteSize, Effect, FileSystem, Layer, Stream} from 'effect'

import {HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {runApp} from '@deslop/runtime/server/cli'
import {layerHttp} from '@deslop/runtime/server/http'
import {layerRpc} from '@deslop/runtime/server/rpc'
import {CurrentGuest} from '@deslop/runtime/shared/auth'

import icon from './icon.svg'

import {PresenceRpcs, visitorOf} from '#presence/contract.ts'
import {Presence} from '#presence/server.ts'
import {ProfileScreen} from '#profile/shared.ts'

const pages = layerHttp(
	Effect.gen(function* () {
		const cv = yield* (yield* FileSystem.FileSystem).readFileString(`${import.meta.dirname}/client/cv.html`)
		return [
			route.guest(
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
	access: 'guest',
	icon,
	// Anyone may open the room's socket, and its largest frame, a join, is a few hundred bytes.
	maxFrameSize: ByteSize.kibibytes(4),
	routes: layerRpc({
		disableTracing: true,
		group: PresenceRpcs,
		handlers: PresenceRpcs.toLayer(
			Effect.gen(function* () {
				const presence = yield* Presence
				return PresenceRpcs.of({
					'presence.join': (payload, options) =>
						Stream.unwrap(
							Effect.map(CurrentGuest, guest => presence.join(payload, options.client.id, visitorOf(guest.id)))
						),
					'presence.move': (payload, options) => presence.move(payload, options.client.id)
				})
			})
		)
	}).pipe(Layer.provide(Presence.layer), Layer.merge(pages)),
	store: false
})
