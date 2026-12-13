import {Array, Config, Effect, Layer, Option, Stream} from 'effect'

import {Notice, layerNotifications} from '@deslop/runtime/server/notifications'
import {GitHubIdFromString, UserId} from '@deslop/runtime/shared/auth'

import {Presence} from './server.ts'

// The owner opts in on the installed server and grants notification permission on their own phone.
export const visitorNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const owner = Option.map(yield* Config.option(Config.schema(GitHubIdFromString, 'PORTFOLIO_OWNER_ID')), id =>
			UserId.make(`github:${id}`)
		)
		return layerNotifications({
			app: 'portfolio',
			cooldown: '0 seconds',
			eligible: id => Option.contains(owner, id),
			events: Stream.throttle((yield* Presence).visits, {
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
