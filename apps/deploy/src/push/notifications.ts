import {DateTime, Effect, Layer} from 'effect'

import {layerNotifications} from '@deslop/runtime/server/notifications'

import {crashesOf, deployNotices} from './policy.ts'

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
				const snapshot = yield* inventory.serviceSnapshot
				const starts = yield* inventory.starts(now)
				// Looked at even while no screen is open, so a tile knows since when an app has been down.
				yield* health.check(snapshot.items, starts, now)
				return deployNotices({...pressure, crashes: crashesOf(starts, snapshot.items, now)})
			})
		})
	})
)
