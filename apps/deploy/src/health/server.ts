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
import type {FileSystem, Path} from 'effect'

import {RANGE_DURATIONS} from '@deslop/components/range'
import type {WallRange} from '@deslop/components/range'
import {Wall} from '@deslop/components/wall'
import {sharedRead} from '@deslop/runtime/server/shared-read'
import {detached} from '@deslop/runtime/shared/spans'
import {watchWall} from '@deslop/runtime/shared/wall'

import {readReleases} from './releases.ts'
import {familyOf, pastOf, standsOf} from './tiles.ts'
import type {Reads, Stand} from './tiles.ts'
import {causeOf, troublesOf} from './trouble.ts'
import type {Since, Trouble} from './trouble.ts'

import type {AppStarts, InventoryItem, ItemId, Snapshot} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'
import {OUT_OF_MEMORY, STOPPED_CLEAN, itemOwner, workloads} from '#inventory/shared.ts'
import {Metrics} from '#metrics/server.ts'
import {diskOutlook, fullIn, ramShortage} from '#push/policy.ts'

// Why each broken app stopped, where its last words say more than systemd does. One that ended as asked said nothing of it.
const readCauses = Effect.fnUntraced(function* (
	log: Inventory['Service']['log'],
	snapshot: Snapshot,
	troubles: HashMap.HashMap<ItemId, Trouble>
) {
	const [found, unread] = yield* pipe(
		snapshot.items,
		Array.filter(
			item =>
				Option.isSome(item.app) &&
				pipe(
					troubles,
					HashMap.get(item.id),
					Option.exists(trouble => trouble.reason !== OUT_OF_MEMORY && trouble.reason !== STOPPED_CLEAN)
				)
		),
		Effect.partition(
			Effect.fnUntraced(function* (item) {
				return {cause: causeOf(yield* log({previous: item.running && !item.failed, unit: item.name})), id: item.id}
			}),
			{concurrency: 4}
		)
	)
	if (Array.isArrayNonEmpty(unread)) yield* Effect.logWarning('An app’s last words could not be read', unread[0])
	return Record.getSomes(Record.fromIterableWith(found, read => Tuple.make(read.id, read.cause)))
})

function appsShown(found: Reads) {
	return Array.map(workloads(found.snapshot), row => itemOwner(row.item))
}

function newestOf<E>(stands: Stream.Stream<readonly Stand[], E>) {
	return Effect.map(Stream.runHead(stands), Option.getOrElse(Array.empty<Stand>))
}

// How the machine, its apps and its helpers stand, worked out once for the web, the iPhone, the tools and the alerts.
export class MachineHealth extends Context.Service<MachineHealth>()('@deslop/deploy/health/server/MachineHealth', {
	make: Effect.gen(function* () {
		const home = yield* Config.String('HOME')
		const inventory = yield* Inventory
		const metrics = yield* Metrics
		// What the machine runs out of, from its stored history alone, so a restart changes nothing.
		const pressure = Effect.gen(function* () {
			const now = yield* DateTime.now
			const capacity = yield* metrics.capacity
			return {
				disk: diskOutlook(capacity, now),
				disksRead: Array.isReadonlyArrayNonEmpty(capacity.disks),
				ram: ramShortage(capacity.minutes, now)
			}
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

		// Never more than a minute old where it is shown. What runs out comes first, since it waits for the disks a start has yet to read.
		const releases = yield* pipe(
			readReleases(home),
			Effect.provideContext(yield* Effect.context<FileSystem.FileSystem | Path.Path>()),
			Effect.cachedWithTTL('50 seconds')
		)
		const day = yield* Effect.cachedWithTTL(
			Effect.gen(function* () {
				const short = yield* pressure
				return {
					history: yield* metrics.read(Duration.days(1)),
					pressure: {
						disk: Option.map(short.disk, disk => fullIn(disk.left)),
						memory: Option.as(short.ram, 'Nearly full for ten minutes or more')
					}
				}
			}),
			exit => (Exit.isSuccess(exit) ? Duration.seconds(50) : Duration.zero)
		)
		const look = Effect.fnUntraced(function* (read: {
			readonly day: Effect.Success<typeof day>
			readonly snapshot: Snapshot
			readonly starts: AppStarts
		}) {
			const troubles = yield* check(read.snapshot.items, read.starts, yield* DateTime.now)
			const causes = yield* readCauses(run => Cache.get(logs, run), read.snapshot, troubles)
			return {
				...read.day,
				causes,
				past: Option.none(),
				releases: yield* releases,
				snapshot: read.snapshot,
				troubles
			} satisfies Reads
		})
		const reads = yield* pipe(
			Stream.zipLatestAll(
				Stream.mapEffect(Stream.tick('5 seconds'), () => inventory.snapshot),
				Stream.mapEffect(Stream.tick('1 minute'), () => starts),
				Stream.mapEffect(Stream.tick('10 seconds'), () => day)
			),
			Stream.mapEffect(live => look({day: live[2], snapshot: live[0], starts: live[1]})),
			sharedRead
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
							Effect.map(metrics.read(range, {apps}), history => ({apps, past: Option.some(pastOf(history, range))}))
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
			releases,
			watch: (asked: Option.Option<WallRange>) =>
				watchWall(
					pipe(
						asked,
						Option.match({onNone: () => stands, onSome: name => over(RANGE_DURATIONS[name], familyOf)}),
						Stream.map(found => Wall.make({tiles: Array.map(found, Struct.get('tile'))}))
					),
					'The resource history could not be read.'
				)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
