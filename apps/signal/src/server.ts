import {ByteSize, Effect, Layer, Stream} from 'effect'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/rpc'
import {CurrentGuest} from '@deslop/runtime/shared/auth'

import icon from './icon.svg'

import {LobbyRpcs} from '#lobby/contract.ts'
import {WorldLobby} from '#lobby/server.ts'

runApp({
	access: 'guest',
	icon,
	maxFrameSize: ByteSize.kibibytes(256),
	routes: Layer.provide(
		layerRpc({
			disableTracing: true,
			group: LobbyRpcs,
			handlers: LobbyRpcs.toLayer(
				Effect.map(WorldLobby, lobby =>
					LobbyRpcs.of({
						'lobby.admin': (payload, options) =>
							Effect.flatMap(CurrentGuest, guest => lobby.admin(payload, options.client, guest)),
						'lobby.again': (payload, options) => lobby.again(payload.key, options.client),
						'lobby.input': payload => lobby.input(payload),
						'lobby.join': (payload, options) =>
							Stream.unwrap(Effect.map(CurrentGuest, guest => lobby.join(payload, options.client, guest))),
						'lobby.leave': (payload, options) => lobby.leave(payload.key, options.client),
						'lobby.meet': (payload, options) => lobby.meet(payload.key, options.client, payload.visit),
						'lobby.name': (payload, options) => lobby.rename(payload, options.client),
						'lobby.ping': () => lobby.ping,
						'lobby.travel': (payload, options) => lobby.travel(payload.key, options.client, payload.shrine)
					})
				)
			)
		}),
		WorldLobby.layer
	),
	store: false
})
