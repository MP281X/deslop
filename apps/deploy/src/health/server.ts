import {
	Array,
	Cache,
	Context,
	DateTime,
	Duration,
	Effect,
	Equivalence,
	Function,
	Exit,
	HashMap,
	Layer,
	Option,
	Record,
	Ref,
	Result,
	Stream,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {ageOf} from '@deslop/components/format'
import {RANGE_DURATIONS} from '@deslop/components/range'
import type {WallRange} from '@deslop/components/range'
import {Wall} from '@deslop/components/wall'
import {sharedRead} from '@deslop/runtime/server/shared-read'
import {detached} from '@deslop/runtime/shared/spans'
import {watchWall} from '@deslop/runtime/shared/wall'

import {releaseReader} from './releases.ts'
import {familyOf, pastOf, standsOf} from './tiles.ts'
import type {Reads, Past} from './tiles.ts'
import {assess, causeOf, troublesOf} from './trouble.ts'
import type {Since} from './trouble.ts'

import type {AppStarts} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'
import {CADDY_UNIT, OUT_OF_MEMORY, STOPPED_CLEAN, itemOwner} from '#inventory/shared.ts'
import {DeployError} from '#machine/contract.ts'
import {Metrics} from '#metrics/server.ts'
import {crashesOf, deployAlerts, diskOutlook, fullIn, ramShortage} from '#push/policy.ts'

// Why each broken app stopped, where its last words say more than systemd does. One that ended as asked said nothing of it.
const readCauses = Effect.fnUntraced(function* (log: Inventory['Service']['log'], rows: Reads['rows']) {
	const [found, unread] = yield* pipe(
		rows,
		Array.filter(
			row =>
				Option.isSome(row.item.app) &&
				Option.exists(row.trouble, trouble => trouble.reason !== OUT_OF_MEMORY && trouble.reason !== STOPPED_CLEAN)
		),
		Array.map(Struct.get('item')),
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
	return Array.map(found.rows, row => itemOwner(row.item))
}

// How the machine, its apps and its helpers stand, worked out once for the web, the iPhone, the tools and the alerts.
export class MachineHealth extends Context.Service<MachineHealth>()('@deslop/deploy/health/server/MachineHealth', {
	make: Effect.gen(function* () {
		const releases = yield* releaseReader
		const inventory = yield* Inventory
		const metrics = yield* Metrics
		// What the machine runs out of, from its stored history alone, so a restart changes nothing.
		const pressure = Effect.gen(function* () {
			const now = yield* DateTime.now
			const capacity = yield* metrics.capacity
			return {
				disk: diskOutlook(capacity, now),
				disksRead: capacity.disksRead && Array.isReadonlyArrayNonEmpty(capacity.disks),
				errors: capacity.errors,
				ram: ramShortage(capacity.minutes, now),
				ramRead:
					capacity.ramRead &&
					Array.countBy(capacity.minutes, minute =>
						DateTime.between(minute.since, {maximum: now, minimum: DateTime.subtract(now, {minutes: 12})})
					) >= 10
			}
		})
		const since = yield* Ref.make<Since>(HashMap.empty())

		const logs = yield* Cache.make({capacity: 32, lookup: inventory.log, timeToLive: '1 minute'})
		const known = yield* Ref.make<{readonly at: DateTime.Utc; readonly starts: AppStarts}>({
			at: yield* DateTime.now,
			starts: []
		})
		const journal = Effect.gen(function* () {
			const now = yield* DateTime.now
			const found = yield* Effect.result(inventory.starts(now))
			if (Result.isSuccess(found)) yield* Ref.set(known, {at: now, starts: found.success})
			const last = yield* Ref.get(known)
			return {errors: Result.isSuccess(found) ? [] : [`Journal: ${ageOf(last.at, now)}`], found, starts: last.starts}
		})
		const current = yield* Effect.cachedWithTTL(
			Effect.gen(function* () {
				const [scan, read] = yield* Effect.all([inventory.snapshot, journal], {concurrency: 'unbounded'})
				const now = yield* DateTime.now
				const snapshot = {...scan, errors: [...scan.errors, ...read.errors]}
				const installed = yield* releases(read.starts)
				const loops = crashesOf(read.starts, now, installed)
				const fresh = Array.filter(scan.items, item => !item.stale)
				const troubles = yield* Ref.modify(since, before =>
					troublesOf(fresh, {loops, now, since: before, starts: read.starts})
				)
				return {
					loops: Result.map(read.found, Function.constant(loops)),
					rows: assess(snapshot, {now, releases: installed, starts: read.starts, troubles}),
					snapshot,
					starts: read.starts
				}
			}),
			'4 seconds'
		)
		const day = yield* Effect.cachedWithTTL(metrics.read(Duration.days(1)), exit =>
			Exit.isSuccess(exit) ? Duration.seconds(50) : Duration.zero
		)
		const withHistory = Effect.fnUntraced(function* (samples: typeof day) {
			const [found, history, short] = yield* Effect.all([current, samples, pressure], {concurrency: 'unbounded'})
			const causes = yield* readCauses(run => Cache.get(logs, run), found.rows)
			return {
				...found,
				causes,
				errors: [...found.snapshot.errors, ...short.errors],
				history,
				past: Option.none<Past>(),
				pressure: {
					disk: Option.map(short.disk, disk => fullIn(disk.left)),
					memory: Option.as(short.ram, 'Nearly full for ten minutes or more')
				}
			} satisfies Reads & typeof found
		})
		const look = withHistory(day)
		const reads = yield* sharedRead(Stream.mapEffect(Stream.tick('5 seconds'), () => look))
		return {
			// What Deploy alerts on and reports to Scope, failing if the journal or user services could not be read so receipts stay untouched.
			alerts: Effect.gen(function* () {
				const [short, found, now] = yield* Effect.all([pressure, current, DateTime.now], {concurrency: 'unbounded'})
				const crashes = yield* Effect.fromResult(found.loops)
				const managed = Array.filter(found.rows, row => Option.isSome(row.item.app) || row.item.name === CADDY_UNIT)
				if (Array.isReadonlyArrayNonEmpty(managed) && Array.some(managed, Struct.get('stale'))) {
					return yield* DeployError.make({message: 'User services could not be read'})
				}
				return deployAlerts({
					...short,
					causes: yield* readCauses(run => Cache.get(logs, run), found.rows),
					crashes,
					now,
					rows: found.rows
				})
			}),
			current,
			history: Effect.fn('MachineHealth.history')((range: Duration.Duration) => withHistory(metrics.read(range))),
			newest: Effect.map(look, found => ({...found, stands: standsOf(found, familyOf)})),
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
				watchWall(
					pipe(
						asked,
						Option.match({
							onNone: () => reads,
							onSome: name => {
								const range = RANGE_DURATIONS[name]
								return pipe(
									Stream.zipLatestWith(
										reads,
										pipe(
											reads,
											Stream.map(appsShown),
											Stream.changesWith(Array.makeEquivalence(Equivalence.strictEqual())),
											Stream.switchMap(apps => Stream.map(Stream.tick('1 minute'), () => apps)),
											Stream.mapEffect(apps =>
												Effect.map(metrics.read(range, {apps}), history => ({
													apps,
													past: Option.some(pastOf(history, range))
												}))
											)
										),
										(found, read) => ({...found, ...read})
									),
									Stream.filter(found => Array.isArrayEmpty(Array.difference(appsShown(found), found.apps))),
									Stream.map(Struct.omit(['apps']))
								)
							}
						}),
						Stream.map((found: Reads) => Wall.make({tiles: Array.map(standsOf(found, familyOf), Struct.get('tile'))}))
					),
					'The resource history could not be read.'
				)
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
