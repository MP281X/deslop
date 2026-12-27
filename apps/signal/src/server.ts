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
						'lobby.again': payload => lobby.again(payload.key),
						'lobby.feel': payload => lobby.feel(payload.feeling),
						'lobby.input': payload => lobby.input(payload),
						'lobby.join': payload => lobby.join(payload),
						'lobby.ping': () => lobby.ping,
						'lobby.restore': payload => lobby.restore(payload),
						'lobby.start': payload => lobby.start(payload.record)
					})
				)
			)
		}),
		WorldLobby.layer
	),
	store: false,
	strangers: true
})
