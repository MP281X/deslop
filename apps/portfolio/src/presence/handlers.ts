import {Effect} from 'effect'

import {PresenceRpcs} from '#presence/contract.ts'
import {Presence} from '#presence/server.ts'

export const PresenceHandlers = PresenceRpcs.toLayer(
	Effect.gen(function* () {
		const presence = yield* Presence
		return PresenceRpcs.of({
			'presence.join': (payload, options) => presence.join(payload, options.client.id),
			'presence.move': (payload, options) => presence.move(payload, options.client.id),
			'presence.recolor': (payload, options) => presence.recolor(payload, options.client.id)
		})
	})
)
