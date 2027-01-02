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
import {ActiveFaults, ActiveServiceFault} from '@deslop/runtime/shared/faults'
import {detached} from '@deslop/runtime/shared/spans'
import {watchWall} from '@deslop/runtime/shared/wall'

import {releaseReader} from './releases.ts'
import {familyOf, pastOf, standsOf} from './tiles.ts'
import type {Reads, Past} from './tiles.ts'
import {assess, causeOf, troublesOf} from './trouble.ts'
import type {Since, Verdict} from './trouble.ts'

import type {AppStarts, ItemId} from '#inventory/contract.ts'
import {Inventory} from '#inventory/server.ts'
import {OUT_OF_MEMORY, STOPPED_CLEAN, itemOwner} from '#inventory/shared.ts'
import {Metrics} from '#metrics/server.ts'
import {addressSinceOf, crashesOf, deployAlerts, diskOutlook, fullIn, ramShortage} from '#push/policy.ts'
import type {CrashLoop} from '#push/policy.ts'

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
		// Keeps address failure start times, last fresh service snapshots (so a stale unit scan never pauses RAM/disk alerts), and recently cleared faults for Scope's quiet tail.
		const alertMemory = yield* Ref.make<{
			readonly active: Readonly<Record<string, ActiveServiceFault>>
			readonly addressSince: HashMap.HashMap<ItemId, DateTime.Utc>
			readonly diskActive: boolean
			readonly diskResolvedAt: Option.Option<DateTime.Utc>
			readonly loops: readonly CrashLoop[]
			readonly resolved: Readonly<Record<string, ActiveServiceFault>>
			readonly rows: readonly Verdict[]
		}>({
			active: {},
			addressSince: HashMap.empty(),
			diskActive: false,
			diskResolvedAt: Option.none(),
			loops: [],
			resolved: {},
			rows: []
		})
		return {
			// What Deploy alerts on and reports to Scope. Stale rows fall back per item so one unreadable service never hides another's downtime or pauses RAM/disk alerts.
			alerts: Effect.gen(function* () {
				const [short, found, now] = yield* Effect.all([pressure, current, DateTime.now], {concurrency: 'unbounded'})
				const before = yield* Ref.get(alertMemory)
				const priorById = Record.fromIterableBy(before.rows, row => row.item.id)
				const rows = Array.isReadonlyArrayNonEmpty(found.rows)
					? Array.map(found.rows, row =>
							row.stale ? pipe(priorById, Record.get(row.item.id), Option.getOrElse(Function.constant(row))) : row
						)
					: before.rows
				const crashes = Result.isSuccess(found.loops) ? found.loops.success : before.loops
				const addressSince = addressSinceOf(rows, before.addressSince, now)
				const evaluated = deployAlerts({
					...short,
					addressSince,
					causes: yield* readCauses(run => Cache.get(logs, run), rows),
					crashes,
					now,
					rows
				})
				const nextActive = Record.fromIterableBy(evaluated.faults.apps, Struct.get('app'))
				// Match Scope's one-week incident window so a quiet incident that ended before Deploy cleared never raises a late alert once Deploy forgets it.
				const keepAfter = DateTime.subtract(now, {days: 7})
				const newlyResolved = pipe(
					before.active,
					Record.filter((_, app) => !Record.has(nextActive, app)),
					Record.map(fault => ActiveServiceFault.make(Struct.assign(fault, {resolvedAt: Option.some(now)})))
				)
				const isFreshResolved = DateTime.isGreaterThan(keepAfter)
				const resolved = Record.filter(
					{...before.resolved, ...newlyResolved},
					(fault, app) => !Record.has(nextActive, app) && Option.exists(fault.resolvedAt, isFreshResolved)
				)
				const diskBefore = before.diskActive ? Option.some(now) : Option.filter(before.diskResolvedAt, isFreshResolved)
				const diskResolvedAt = evaluated.faults.disk ? Option.none<DateTime.Utc>() : diskBefore
				yield* Ref.set(alertMemory, {
					active: nextActive,
					addressSince,
					diskActive: evaluated.faults.disk,
					diskResolvedAt,
					loops: crashes,
					resolved,
					rows
				})
				return {
					faults: ActiveFaults.make({
						apps: [...evaluated.faults.apps, ...Record.values(resolved)],
						disk: evaluated.faults.disk,
						diskResolvedAt,
						ram: evaluated.faults.ram
					}),
					notices: evaluated.notices
				}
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
