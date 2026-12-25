import {ByteSize, Effect, Layer} from 'effect'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'

import icon from './icon.svg'

import {RideRpcs} from '#room/contract.ts'
import {Rooms} from '#room/server.ts'

runApp({
	icon,
	maxFrameSize: ByteSize.kibibytes(8),
	routes: Layer.provide(
		layerRpc({
			disableTracing: true,
			group: RideRpcs,
			handlers: RideRpcs.toLayer(
				Effect.map(Rooms, rooms =>
					RideRpcs.of({
						'room.choose': (payload, options) => rooms.choose(payload.change, payload.count, options.client.id),
						'room.feel': payload => rooms.feel(payload.feeling),
						'room.join': (_, options) => rooms.join(options.client.id),
						'room.move': (payload, options) => rooms.move(payload.marks, options.client.id),
						'room.say': (payload, options) => rooms.say(payload.word, options.client.id),
						'room.shatter': (payload, options) => rooms.shatter(payload.giant, options.client.id)
					})
				)
			)
		}),
		Rooms.layer
	),
	store: false
})
