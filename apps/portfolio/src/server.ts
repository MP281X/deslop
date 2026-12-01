import {ByteSize, Layer} from 'effect'

import {runApp} from '@deslop/runtime/server/cli'
import {layerRpc} from '@deslop/runtime/server/http'

import icon from './web/icon.svg'

import {PresenceRpcs} from '#presence/contract.ts'
import {PresenceHandlers} from '#presence/handlers.ts'
import {Presence} from '#presence/server.ts'

runApp({
	icon,
	// Anyone may open the room's socket, and its largest frame, a join, is a few hundred bytes.
	maxFrameSize: ByteSize.kibibytes(4),
	routes: Layer.provide(
		layerRpc({disableTracing: true, group: PresenceRpcs, handlers: PresenceHandlers}),
		Presence.layer
	)
})
