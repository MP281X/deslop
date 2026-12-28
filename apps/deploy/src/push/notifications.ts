import {Effect, Layer} from 'effect'

import {layerNotifications} from '@deslop/runtime/server/notifications'

import {deployNotices} from './policy.ts'

import {MachineHealth} from '#health/server.ts'

// Crash loops from the journal's starts of the last hour, and the RAM and disk the machine runs out of.
export const deployNotifications = Layer.unwrap(
	Effect.gen(function* () {
		const health = yield* MachineHealth

		return layerNotifications({
			access: 'admin',
			cooldown: '30 minutes',
			every: '30 seconds',
			read: Effect.gen(function* () {
				const [pressure, found] = yield* Effect.all([health.pressure, health.current], {concurrency: 'unbounded'})
				return deployNotices({...pressure, crashes: yield* Effect.fromResult(found.loops)})
			})
		})
	})
)
