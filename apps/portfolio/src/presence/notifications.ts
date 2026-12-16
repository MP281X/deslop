import {Array, Effect, Layer, Option, Stream} from 'effect'

import {Notice, layerNotifications} from '@deslop/runtime/server/notifications'

import {Presence} from './server.ts'

// The owner opts in on the installed server and grants notification permission on their own phone.
export const visitorNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const presence = yield* Presence
		return layerNotifications({
			app: 'portfolio',
			cooldown: '0 seconds',
			eligible: id => Option.contains(presence.owner, id),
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
						audience: 'members',
						body: 'Someone is exploring your portfolio.',
						keys: ['visit'],
						title: 'New visitor'
					})
				])
		})
	})
)
