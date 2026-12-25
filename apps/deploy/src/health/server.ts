import {
	Array,
	Cache,
	Config,
	Context,
	DateTime,
	Duration,
	Effect,
	Equivalence,
	Exit,
	HashMap,
	Layer,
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
import {detached} from '@deslop/runtime/shared/spans'
import {watchTiles} from '@deslop/runtime/shared/wall'

import {readReleases} from './releases.ts'
import {familyOf, pastOf, standsOf} from './tiles.ts'
import type {Reads, Stand} from './tiles.ts'
import {causeOf, troublesOf} from './trouble.ts'
import type {Since, Trouble} from './trouble.ts'

import type {InventoryItem, ItemId, Snapshot} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'
import {OUT_OF_MEMORY, deslopApp, itemOwner, workloads} from '#inventory/shared.ts'
import {Machine} from '#machine/server.ts'
import {HistoryQuery} from '#metrics/contract.ts'
import type {AppStarts} from '#metrics/contract.ts'
import {Metrics} from '#metrics/server.ts'
import {PRESSURE, diskOutlook, ramSince} from '#push/policy.ts'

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

function appsShown(found: Reads) {
	return Array.map(workloads(found.snapshot.items), row => itemOwner(row.item))
}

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
		// What the machine runs out of. Since when RAM is short is kept in memory, so a restart starts it over.
		const pressure = Effect.gen(function* () {
			const now = yield* DateTime.now
			const reading = Option.map(yield* metrics.recent, point => ({
				at: point.time,
				share: point.memoryTotal > 0 ? (point.memoryUsed * 100) / point.memoryTotal : 0,
				total: point.memoryTotal
			}))
			const lasting = Option.filter(yield* Ref.updateAndGet(ram, previous => ramSince(previous, reading)), start =>
				pipe(start, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(PRESSURE.sustained))
			)
			return {disk: diskOutlook(yield* metrics.storage, now), ram: Option.andThen(lasting, reading)}
		})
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

		// Never more than a minute old where it is shown; without its disks, which come a moment after Deploy starts, it is not kept.
		const day = yield* Effect.cachedWithTTL(
			Effect.gen(function* () {
				const [history, releases, short] = yield* Effect.all(
					[metrics.read(HistoryQuery.make({minutes: Duration.days(1)})), readReleases(home), pressure],
					{concurrency: 'unbounded'}
				)
				return {
					history,
					pressure: {
						disk: Option.map(
							short.disk,
							disk => `Full in about ${windowOf(Duration.max(disk.left, Duration.hours(1)))}`
						),
						memory: Option.as(short.ram, 'Nearly full for ten minutes or more')
					},
					releases
				}
			}),
			exit =>
				Exit.isSuccess(exit) && Array.isReadonlyArrayNonEmpty(exit.value.history.disks)
					? Duration.seconds(50)
					: Duration.zero
		)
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
				Stream.mapEffect(Stream.tick('10 seconds'), () => day)
			),
			Stream.mapEffect(live => look({day: live[2], snapshot: live[0], starts: live[1]})),
			// Held only while someone watches: kept any longer, a read that failed would replay to whoever asks again.
			Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
		)
		const stands = Stream.map(reads, found => standsOf(found, familyOf))
		// Over the range a page or an agent asks for, of the apps shown alone: read anew every minute, and when another is shown. That one waits for its history, or it would be drawn as idle.
		function over(range: Duration.Duration, kindOf: Parameters<typeof standsOf>[1]) {
			return pipe(
				Stream.zipLatestWith(
					reads,
					pipe(
						reads,
						Stream.map(appsShown),
						Stream.changesWith(Array.makeEquivalence(Equivalence.strictEqual())),
						Stream.switchMap(apps => Stream.map(Stream.tick('1 minute'), () => apps)),
						Stream.mapEffect(apps =>
							Effect.map(metrics.read(HistoryQuery.make({minutes: range}), {apps}), history => ({
								apps,
								past: Option.some(pastOf(history, range))
							}))
						)
					),
					(found, read) => ({...found, ...read})
				),
				Stream.filter(found => Array.isArrayEmpty(Array.difference(appsShown(found), found.apps))),
				Stream.map(found => standsOf(found, kindOf))
			)
		}
		return {
			check,
			newest: newestOf(stands),
			// Each helper on its own tile, since an agent asks for one by name.
			newestOver: Effect.fn('MachineHealth.newestOver')((range: Duration.Duration) =>
				newestOf(over(range, Struct.get('id')))
			),
			// The first look, started before it is asked for and held until it is. What it reads serves every later viewer too, so it is a stream of its own and no part of the request that opened the app.
			opened: detached(
				'MachineHealth.opened',
				reads.pipe(
					Stream.runDrain,
					Effect.timeoutOption('4 seconds'),
					Effect.ignore({log: 'Warn', message: 'The first look was not started early'})
				),
				{attributes: {'rpc.stream': true}}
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
