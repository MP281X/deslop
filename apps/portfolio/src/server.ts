import {ByteSize, Effect, Layer, Stream} from 'effect'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/rpc'
import {CurrentGuest} from '@deslop/runtime/shared/auth'

import icon from './icon.svg'

import {PresenceRpcs, visitorOf} from '#presence/contract.ts'
import {Presence} from '#presence/server.ts'
import {ProfileScreen} from '#profile/shared.ts'

runApp({
	access: 'guest',
	icon,
	// Anyone may open the room's socket, and its largest frame, a join, is a few hundred bytes.
	maxFrameSize: ByteSize.kibibytes(4),
	pages: [ProfileScreen.cvPath],
	routes: Layer.provide(
		layerRpc({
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
		}),
		Presence.layer
	),
	store: false
})
