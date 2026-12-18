import {Array, Effect, Layer, Stream} from 'effect'

import {Notice, layerNotifications} from '@deslop/runtime/server/notifications'

import {Presence} from './server.ts'

// Gateway's admin, the owner, grants notification permission on their own phone; nobody else hears of visits.
export const visitorNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const presence = yield* Presence
		return layerNotifications({
			app: 'portfolio',
			cooldown: '0 seconds',
			eligible: (_, admin) => admin,
			events: Stream.throttle(presence.visits, {
				cost: Array.length,
				duration: '15 minutes',
				strategy: 'enforce',
				units: 1
			}),
			quiet: true,
			read: () =>
				Effect.succeed([
					Notice.make({
						audience: 'admin',
						body: 'Someone is exploring your portfolio.',
						keys: ['visit'],
						title: 'New visitor'
					})
				])
		})
	})
)
