import {ByteSize, Effect, Layer} from 'effect'

import {runApp} from '@deslop/runtime/server/cli'
import {GuestSessions} from '@deslop/runtime/server/guests'
import {layerRpc} from '@deslop/runtime/server/http'

import icon from './icon.svg'

import {PresenceRpcs} from '#presence/contract.ts'
import {Presence} from '#presence/server.ts'
import {pages} from '#profile/handlers.ts'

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
				const guests = yield* GuestSessions
				return PresenceRpcs.of({
					'presence.join': (payload, options) =>
						presence.join(payload, options.client.id, guests.watch(options.headers)),
					'presence.move': (payload, options) => presence.move(payload, options.client.id)
				})
			})
		)
	}).pipe(Layer.provide(GuestSessions.layer), Layer.provide(Presence.layer), Layer.merge(pages)),
	store: false,
	strangers: true
})
