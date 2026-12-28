import {ByteSize, Effect, Layer} from 'effect'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/rpc'

import icon from './icon.svg'

import {LobbyRpcs} from '#lobby/contract.ts'
import {WorldLobby} from '#lobby/server.ts'

runApp({
	icon,
	maxFrameSize: ByteSize.kibibytes(256),
	routes: Layer.provide(
		layerRpc({
			disableTracing: true,
			group: LobbyRpcs,
			handlers: LobbyRpcs.toLayer(
				Effect.map(WorldLobby, lobby =>
					LobbyRpcs.of({
						'lobby.again': (payload, options) => lobby.again(payload.key, options.client),
						'lobby.feel': (payload, options) => lobby.feel(payload.feeling, options.client),
						'lobby.input': payload => lobby.input(payload),
						'lobby.join': (payload, options) => lobby.join(payload, options.client),
						'lobby.leave': (payload, options) => lobby.leave(payload.key, options.client),
						'lobby.ping': () => lobby.ping,
						'lobby.start': (payload, options) => lobby.start(payload.record, options.client)
					})
				)
			)
		}),
		WorldLobby.layer
	),
	store: false,
	strangers: true
})
