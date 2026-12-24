import {Array, DateTime, Effect, Layer, Option} from 'effect'

import {layerNotifications} from '@deslop/runtime/server/notifications'

import {crashLoop, crashesOf, deployNotices} from './policy.ts'

import {MachineHealth} from '#health/server.ts'
import {Inventory} from '#inventory/server.ts'

// Crash loops from the journal's starts of the last hour, and the RAM and disk the machine runs out of.
export const deployNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const health = yield* MachineHealth
		const inventory = yield* Inventory
		return layerNotifications({
			app: 'deploy',
			cooldown: '30 minutes',
			every: '30 seconds',
			read: Effect.fnUntraced(function* () {
				const now = yield* DateTime.now
				const pressure = yield* health.pressure
				const starts = yield* inventory.starts(now)
				// Only a loop needs the services: to name its app, and to know since when it has been down even while no screen is open.

				const items = Array.some(starts, app => Option.isSome(crashLoop(app.at, now)))
					? (yield* inventory.serviceSnapshot).items
					: []
				yield* health.check(items, starts, now)
				return deployNotices({...pressure, crashes: crashesOf(starts, items, now)})
			})
		})
	})
)
