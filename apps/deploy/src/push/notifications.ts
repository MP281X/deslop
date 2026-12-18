import {Array, DateTime, Duration, Effect, Function, Layer, Number, Option, Ref, Stream, Struct, pipe} from 'effect'

import {Migrator} from 'effect/sql'

import {layerNotifications} from '@deslop/runtime/server/notifications'

import {migrations} from './migrations.ts'
import {crashesOf, deployNotices, diskOutlook, keepUsage, PRESSURE, ramSince} from './policy.ts'
import type {Usage} from './policy.ts'

import {Inventory} from '#inventory/server.ts'
import {Metrics} from '#metrics/server.ts'

// Crash loops from the journal's starts of the last hour; RAM and disk growth from readings kept in memory, so a restart starts them over.
export const deployNotifications = Layer.provide(
	Layer.unwrap(
		Effect.gen(function* () {
			const inventory = yield* Inventory
			const metrics = yield* Metrics
			const ram = yield* Ref.make(Option.none<DateTime.Utc>())
			const usage = yield* Ref.make<readonly Usage[]>([])
			return layerNotifications({
				app: 'deploy',
				cooldown: '30 minutes',
				eligible: Function.constTrue,
				events: Stream.tick('30 seconds'),
				read: Effect.fnUntraced(function* () {
					const now = yield* DateTime.now
					const recent = yield* metrics.recent
					const reading = Option.map(recent.point, point => ({
						at: point.time,
						share: point.memoryTotal > 0 ? (point.memoryUsed * 100) / point.memoryTotal : 0,
						total: point.memoryTotal
					}))
					const since = yield* Ref.updateAndGet(ram, previous => ramSince(previous, reading))
					const used = pipe(recent.disks, Array.map(Struct.get('used')), Number.sumAll)
					const history = yield* Array.isReadonlyArrayEmpty(recent.disks)
						? Ref.get(usage)
						: Ref.updateAndGet(usage, kept => keepUsage(kept, {at: now, used}))
					const sustained = Option.exists(since, start =>
						pipe(start, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(PRESSURE.sustained))
					)
					const snapshot = yield* inventory.serviceSnapshot
					return deployNotices({
						crashes: crashesOf(yield* inventory.starts(now), snapshot.items, now),
						disk: diskOutlook(history, recent.disks, now),
						ram: Option.filter(reading, () => sustained),
						ramShare: Option.map(reading, Struct.get('share'))
					})
				})
			})
		})
	),
	Layer.effectDiscard(Migrator.make({})({loader: Migrator.fromRecord(migrations), table: 'alerts_migrations'}))
)
