import {
	Array,
	Cache,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	HashMap,
	Layer,
	Number,
	Option,
	Record,
	Ref,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {windowOf} from '@deslop/components/format'
import {RANGE_DURATIONS} from '@deslop/components/range'
import type {WallRange} from '@deslop/components/range'
import {watchTiles} from '@deslop/runtime/shared/wall'

import {readReleases} from './releases.ts'
import {familyOf, pastOf, standsOf} from './tiles.ts'
import type {Reads, Stand} from './tiles.ts'
import {causeOf, troublesOf} from './trouble.ts'
import type {Since, Trouble} from './trouble.ts'

import type {InventoryItem, ItemId, Snapshot} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'
import {OUT_OF_MEMORY, deslopApp} from '#inventory/shared.ts'
import {Machine} from '#machine/server.ts'
import {HistoryQuery} from '#metrics/contract.ts'
import type {AppStarts} from '#metrics/contract.ts'
import {Metrics} from '#metrics/server.ts'
import {PRESSURE, diskOutlook, keepUsage, ramSince} from '#push/policy.ts'
import type {DiskReading} from '#push/policy.ts'

// What the machine runs out of, from readings kept in memory, so a restart starts them over.
const readPressure = Effect.fnUntraced(function* (held: {
	readonly ram: Ref.Ref<Option.Option<DateTime.Utc>>
	readonly usage: Ref.Ref<readonly DiskReading[]>
}) {
	const now = yield* DateTime.now
	const recent = yield* (yield* Metrics).recent
	const reading = Option.map(recent.point, point => ({
		at: point.time,
		share: point.memoryTotal > 0 ? (point.memoryUsed * 100) / point.memoryTotal : 0,
		total: point.memoryTotal
	}))
	const since = yield* Ref.updateAndGet(held.ram, previous => ramSince(previous, reading))
	const used = pipe(recent.disks, Array.map(Struct.get('used')), Number.sumAll)
	const history = yield* Array.isReadonlyArrayEmpty(recent.disks)
		? Ref.get(held.usage)
		: Ref.updateAndGet(held.usage, kept => keepUsage(kept, {at: now, used}))
	return {
		disk: diskOutlook(history, recent.disks, now),
		ram: Option.filter(reading, () =>
			Option.exists(since, start =>
				pipe(start, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(PRESSURE.sustained))
			)
		)
	}
})

// Why each broken app stopped, where its last words say more than systemd does.
const readCauses = Effect.fnUntraced(function* (
	log: Inventory['Service']['log'],
	snapshot: Snapshot,
	troubles: HashMap.HashMap<ItemId, Trouble>
) {
	const [found, unread] = yield* pipe(
		snapshot.items,
		Array.filter(
			item =>
				Option.isSome(deslopApp(item)) &&
				pipe(
					troubles,
					HashMap.get(item.id),
					Option.exists(trouble => trouble.reason !== OUT_OF_MEMORY)
				)
		),
		Effect.partition(
			Effect.fnUntraced(function* (item) {
				return {
					cause: causeOf(yield* log({previous: item.running && item.health === 'quiet', unit: item.name})),
					id: item.id
				}
			}),
			{concurrency: 4}
		)
	)
	if (Array.isArrayNonEmpty(unread)) yield* Effect.logWarning('An app’s last words could not be read', unread[0])
	return Record.getSomes(Record.fromIterableWith(found, read => Tuple.make(read.id, read.cause)))
})

function newestOf<E>(stands: Stream.Stream<readonly Stand[], E>) {
	return Effect.map(Stream.runHead(stands), Option.getOrElse(Array.empty<Stand>))
}

// How the machine, its apps and its helpers stand, worked out once for the web, the iPhone, the tools and the alerts.
export class MachineHealth extends Context.Service<MachineHealth>()('@deslop/deploy/health/server/MachineHealth', {
	make: Effect.gen(function* () {
		const home = yield* Config.String('HOME')
		const inventory = yield* Inventory
		const machine = yield* Machine
		const metrics = yield* Metrics
		const ram = yield* Ref.make(Option.none<DateTime.Utc>())
		const usage = yield* Ref.make<readonly DiskReading[]>([])
		const pressure = Effect.provideService(readPressure({ram, usage}), Metrics, metrics)
		const since = yield* Ref.make<Since>(HashMap.empty())

		// What is in trouble, remembering since when.
		function check(items: readonly InventoryItem[], apps: AppStarts, now: DateTime.Utc) {
			return Ref.modify(since, before => troublesOf(items, {now, since: before, starts: apps}))
		}

		// A look at every item comes every few seconds; an app's last words are read again once a minute.
		const logs = yield* Cache.make({capacity: 32, lookup: inventory.log, timeToLive: '1 minute'})
		// Every app's starts and ends in the last hour. A read that fails leaves the last one standing, or trouble would look like calm.
		const known = yield* Ref.make<AppStarts>([])
		const starts = pipe(
			DateTime.now,
			Effect.flatMap(inventory.starts),
			Effect.tap(read => Ref.set(known, read)),
			Effect.catch(error =>
				Effect.andThen(Effect.logWarning('The starts of the last hour could not be read', error), Ref.get(known))
			)
		)

		const day = Effect.gen(function* () {
			const history = yield* metrics.read(HistoryQuery.make({minutes: Duration.days(1)}))
			const releases = yield* readReleases(home)
			const short = yield* pressure
			return {
				history,
				pressure: {
					disk: Option.map(short.disk, disk => `Full in about ${windowOf(Duration.max(disk.left, Duration.hours(1)))}`),
					memory: Option.as(short.ram, 'Nearly full for ten minutes or more')
				},
				releases
			}
		})
		const look = Effect.fnUntraced(function* (read: {
			readonly day: Effect.Success<typeof day>
			readonly snapshot: Snapshot
			readonly starts: AppStarts
		}) {
			const troubles = yield* check(read.snapshot.items, read.starts, yield* DateTime.now)
			const causes = yield* readCauses(run => Cache.get(logs, run), read.snapshot, troubles)
			return {...read.day, causes, past: Option.none(), snapshot: read.snapshot, troubles} satisfies Reads
		})
		const reads = yield* pipe(
			Stream.zipLatestAll(
				Stream.mapEffect(Stream.tick('5 seconds'), () => machine.snapshot),
				Stream.mapEffect(Stream.tick('1 minute'), () => starts),
				pipe(
					Stream.tick('1 minute'),
					// The disks are first read a moment after Deploy starts.
					Stream.merge(Stream.fromEffect(Effect.sleep('10 seconds'))),
					Stream.mapEffect(() => day)
				)
			),
			Stream.mapEffect(live => look({day: live[2], snapshot: live[0], starts: live[1]})),
			// Held only while someone watches: kept any longer, a read that failed would replay to whoever asks again.
			Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
		)
		const stands = Stream.map(reads, found => standsOf(found, familyOf))
		// Over the range a page or an agent asks for, read anew as often as the day.
		function over(range: Duration.Duration, kindOf: Parameters<typeof standsOf>[1]) {
			return Stream.zipLatestWith(
				reads,
				Stream.mapEffect(Stream.tick('1 minute'), () =>
					Effect.map(metrics.read(HistoryQuery.make({minutes: range})), history => pastOf(history, range))
				),
				(found, past) => standsOf({...found, past: Option.some(past)}, kindOf)
			)
		}
		return {
			check,
			newest: newestOf(stands),
			// Each helper on its own tile, since an agent asks for one by name.
			newestOver: Effect.fn('MachineHealth.newestOver')((range: Duration.Duration) =>
				newestOf(over(range, Struct.get('id')))
			),
			pressure,
			watch: (asked: Option.Option<WallRange>) =>
				watchTiles(
					Option.match(asked, {onNone: () => stands, onSome: name => over(RANGE_DURATIONS[name], familyOf)}),
					'The resource history could not be read.'
				)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
