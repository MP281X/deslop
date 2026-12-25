import {ByteSize, Effect, Layer} from 'effect'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'

import icon from './icon.svg'

import {RideRpcs} from '#room/contract.ts'
import {Rooms} from '#room/server.ts'

runApp({
	icon,
	maxFrameSize: ByteSize.kibibytes(32),
	routes: Layer.provide(
		layerRpc({
			disableTracing: true,
			group: RideRpcs,
			handlers: RideRpcs.toLayer(
				Effect.map(Rooms, rooms =>
					RideRpcs.of({
						'room.feel': payload => rooms.feel(payload.feeling),
						'room.join': (payload, options) => rooms.join(payload, options.client.id),
						'room.move': (payload, options) => rooms.move(payload, options.client.id)
					})
				)
			)
		}),
		Rooms.layer
	),
	store: false
})
