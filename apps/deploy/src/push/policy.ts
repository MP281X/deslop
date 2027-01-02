import {Array, DateTime, Duration, Function, HashMap, Number, Option, Record, String, Struct, Tuple, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {capacityOf, countOf, memoryOf, momentOf, percentOf, spanOf, timesOf, windowOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId} from '@deslop/runtime/server/notifications'
import {ActiveFaults, ActiveServiceFault} from '@deslop/runtime/shared/faults'

import type {Release, Verdict} from '#health/trouble.ts'
import {MACHINE} from '#inventory/contract.ts'
import type {AppStarts, ItemId} from '#inventory/contract.ts'
import {CADDY_UNIT, OUT_OF_MEMORY, STOPPED_CLEAN, workloadTitle} from '#inventory/shared.ts'
import type {Disk, MachineSample, Sample} from '#metrics/contract.ts'

const LOOP = {steady: Duration.minutes(30), window: Duration.minutes(10)} as const
// A broken public address gets the same one-minute grace as a restart before alerting.
const ADDRESS_GRACE = Duration.minutes(1)
// RAM above this share for this long, or a disk that fills within a day, is the machine running out.
export const PRESSURE = {disk: Duration.hours(24), ram: 90, sustained: Duration.minutes(10)} as const

// How full RAM is, if it was above its limit for ten of the last twelve minutes: a restart of Deploy or a short dip may cost two, never the run.
export function ramShortage(minutes: readonly (MachineSample | Sample)[], now: DateTime.Utc) {
	const window = {maximum: now, minimum: DateTime.subtract(now, {minutes: 12})}
	const short = pipe(
		minutes,
		Array.filter(minute => DateTime.between(minute.since, window)),
		Array.map(minute => ({share: (minute.memoryUsed * 100) / minute.memoryTotal, total: minute.memoryTotal})),
		Array.filter(minute => minute.share > PRESSURE.ram)
	)
	return Option.filter(Array.last(short), () => short.length >= Duration.toMinutes(PRESSURE.sustained))
}

// When the disks fill, if within a day: at the last day's growth or its last quarter's, the slower of the two, so growth given back or over with doesn't count. Hours nobody read add none, so a short history says nothing. The last hundredth always counts as a day's growth, or full disks, which grow no more, would fall silent.
export function diskOutlook(
	storage: {readonly day: readonly (MachineSample | Sample)[]; readonly disks: readonly Disk[]},
	now: DateTime.Utc
) {
	const total = pipe(storage.disks, Array.map(Struct.get('total')), Number.sumAll)
	const used = pipe(storage.disks, Array.map(Struct.get('used')), Number.sumAll)
	function grownOver(span: Duration.Duration) {
		return pipe(
			storage.day,
			Array.findFirst(reading =>
				DateTime.isGreaterThanOrEqualTo(reading.time, DateTime.subtractDuration(now, span))
					? reading.storageUsed
					: Option.none()
			),
			Option.match({onNone: Function.constant(0), onSome: before => used - before})
		)
	}
	const grew = grownOver(PRESSURE.disk)
	const pace = pipe(grownOver(Duration.divideUnsafe(PRESSURE.disk, 4)) * 4, Number.min(grew), Number.max(total / 100))
	return total - used < pace
		? Option.some({
				grew: Number.max(grew, 0),
				left: Duration.times(PRESSURE.disk, (total - used) / pace),
				share: (used * 100) / total
			})
		: Option.none()
}

// Two crashes within ten minutes, ignoring clean stops. Only a fresh crash can start another loop after half an hour of quiet.
export function crashesOf(starts: AppStarts, now: DateTime.Utc, releases: Readonly<Record<string, Release>> = {}) {
	return Array.flatMap(starts, app => {
		const release = Record.get(releases, app.app)
		const crashes = Array.filter(
			app.stops,
			stop =>
				stop.reason !== STOPPED_CLEAN &&
				!Option.exists(release, found => found.confirmed && DateTime.isGreaterThan(found.at, stop.at))
		)
		return pipe(
			crashes,
			Array.findFirst((stop, i) =>
				pipe(
					crashes,
					Array.get(Number.increment(i)),
					Option.exists(older => pipe(older.at, DateTime.distance(stop.at), Duration.isLessThan(LOOP.window)))
				)
			),
			Option.toArray,
			Array.map(stop => {
				const last = pipe(
					[...app.at, ...Array.map(crashes, Struct.get('at'))],
					Array.sort(DateTime.Order),
					Array.reduce(stop.at, (before, at) =>
						DateTime.isGreaterThan(at, before) && pipe(before, DateTime.distance(at), Duration.isLessThan(LOOP.steady))
							? at
							: before
					)
				)
				const since = pipe(
					crashes,
					Array.filter(crash => DateTime.isLessThanOrEqualTo(crash.at, stop.at)),
					Array.reduce(stop.at, (earliest, crash) =>
						pipe(crash.at, DateTime.distance(earliest), Duration.isLessThan(LOOP.steady)) ? crash.at : earliest
					)
				)
				return {
					app: app.app,
					at: pipe(crashes, Array.head, Option.map(Struct.get('at')), Option.getOrElse(Function.constant(stop.at))),
					memory: Option.flatMap(Array.head(crashes), Struct.get('memory')),
					reason: Option.map(Array.head(crashes), Struct.get('reason')),
					restarts: app.at.length,
					since,
					steady:
						pipe(last, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(LOOP.steady)) &&
						!pipe(
							app.stops,
							Array.head,
							Option.exists(end => !Array.some(app.at, DateTime.isGreaterThanOrEqualTo(end.at)))
						)
				}
			})
		)
	})
}

export type CrashLoop = Array.ReadonlyArray.Infer<ReturnType<typeof crashesOf>>

// When a disk with this much time left is full, in words.
export function fullIn(left: Duration.Duration) {
	return `Full in about ${windowOf(Duration.max(left, Duration.hours(1)))}`
}

function gigabytes(bytes: number) {
	return capacityOf(bytes / 1e9)
}

// A missing reading keeps the same receipt without opening or withdrawing a warning; a cleared one replaces an open warning in place.
function machineNotice(
	resource: string,
	copy: {
		readonly body: Option.Option<string>
		readonly clearedBody: string
		readonly clearedTitle: string
		readonly title: string
	},
	state: {readonly read: boolean}
) {
	const shared = {
		id: NoticeId.make(`machine:${resource}`),
		path: Option.some(Tile.address(MACHINE)),
		reopen: Option.some(Duration.days(1)),
		thread: 'machine'
	}
	if (!state.read) {
		return Notice.make({...shared, body: '', replaces: true, title: copy.title})
	}
	return Option.match(copy.body, {
		onNone: () =>
			Notice.make({...shared, body: copy.clearedBody, level: 'passive', replaces: true, title: copy.clearedTitle}),
		onSome: text => Notice.make({...shared, body: text, title: copy.title})
	})
}

function downTitle(title: string, reason: string) {
	if (reason === 'Keeps restarting') return `${title} keeps restarting`
	if (reason === STOPPED_CLEAN) return `${title} is down`
	return `${title} is down: ${reason}`
}

function crashDetail(crash: CrashLoop, options: {readonly isOom: boolean; readonly plain: Option.Option<string>}) {
	if (options.isOom) return Option.map(crash.memory, bytes => `killed at ${memoryOf(bytes / 1e6)}`)
	if (Option.isSome(options.plain)) return Option.none<string>()
	return Option.map(crash.reason, String.uncapitalize)
}

// Tracks when each exposure address first started failing so transient reloads do not alert and `since` never drifts.
export function addressSinceOf(
	rows: readonly Verdict[],
	previous: HashMap.HashMap<ItemId, DateTime.Utc>,
	now: DateTime.Utc
) {
	return pipe(
		rows,
		Array.filter(row => !row.stale && Option.isSome(row.address)),
		Array.map(row =>
			Tuple.make(row.item.id, pipe(previous, HashMap.get(row.item.id), Option.getOrElse(Function.constant(now))))
		),
		HashMap.fromIterable
	)
}

// The alerts Deploy owes now and the active faults it exposes to Scope, computed once so the two never disagree: one per app or proxy (covering crash loops, downtime and broken addresses) replaced in place when it recovers, and one per resource running out.
export function deployAlerts(state: {
	readonly addressSince?: HashMap.HashMap<ItemId, DateTime.Utc>
	readonly causes?: Readonly<Record<ItemId, string>>
	readonly crashes: readonly CrashLoop[]
	readonly disk: ReturnType<typeof diskOutlook>
	// False until the disks were read once since Deploy started.
	readonly disksRead: boolean
	readonly now?: DateTime.Utc
	readonly ram: ReturnType<typeof ramShortage>
	readonly ramRead?: boolean
	readonly rows?: readonly Verdict[]
}) {
	const causes = state.causes ?? {}
	const now = state.now ?? DateTime.makeUnsafe(0)
	const sinceMap = state.addressSince ?? HashMap.empty<ItemId, DateTime.Utc>()
	const rows = state.rows ?? []
	// An exposure failure shared by multiple apps (or named as Caddy's own refusal) is one Proxy fault, never one per app.
	const lastingAddresses = pipe(
		rows,
		Array.map(row =>
			pipe(
				row.address,
				Option.filter(() => !row.stale && Option.isSome(row.item.app)),
				Option.flatMap(reason => {
					const since = pipe(sinceMap, HashMap.get(row.item.id), Option.getOrElse(Function.constant(now)))
					return pipe(since, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(ADDRESS_GRACE))
						? Option.some({id: row.item.id, reason, since})
						: Option.none()
				})
			)
		),
		Array.getSomes
	)
	const reasonCounts = pipe(
		lastingAddresses,
		Array.groupBy(Struct.get('reason')),
		Record.map(found => found.length)
	)
	const proxyAddress = Array.findFirst(
		lastingAddresses,
		found =>
			String.startsWith(found.reason, 'Caddy ') ||
			pipe(
				reasonCounts,
				Record.get(found.reason),
				Option.exists(n => n >= 2)
			)
	)
	const appAddresses = pipe(
		lastingAddresses,
		Array.filter(found => !Option.exists(proxyAddress, shared => shared.reason === found.reason)),
		Record.fromIterableBy(Struct.get('id'))
	)

	const crashByApp = Record.fromIterableBy(state.crashes, Struct.get('app'))
	const managed = pipe(
		rows,
		Array.map(row =>
			pipe(
				row.item.app,
				Option.orElse(() => (row.item.name === CADDY_UNIT ? Option.some('proxy') : Option.none<string>())),
				Option.map(key => ({
					crash: Record.get(crashByApp, key),
					key,
					path: Option.some(Tile.address(Option.isSome(row.item.app) ? key : row.item.id)),
					row: Option.some(row),
					title: workloadTitle(row.item)
				}))
			)
		),
		Array.getSomes
	)
	const seen = Record.fromIterableBy(managed, Struct.get('key'))
	const extraCrashes = pipe(
		state.crashes,
		Array.filter(crash => !Record.has(seen, crash.app)),
		Array.map(crash => ({
			crash: Option.some(crash),
			key: crash.app,
			path: Option.some(Tile.address(crash.app)),
			row: Option.none<Verdict>(),
			title: appTitle(crash.app)
		}))
	)
	const extraProxy =
		Option.isSome(proxyAddress) && !Record.has(seen, 'proxy')
			? [
					{
						crash: Option.none<CrashLoop>(),
						key: 'proxy',
						path: Option.some(Tile.address(MACHINE)),
						row: Option.none<Verdict>(),
						title: 'Proxy'
					}
				]
			: []
	const services = Array.map([...managed, ...extraCrashes, ...extraProxy], entry => {
		const shared = {id: NoticeId.make(`service:${entry.key}`), path: entry.path, thread: 'crashes'}
		const version = Option.flatMap(entry.row, row => Option.map(row.release, Struct.get('version')))
		const logCause = Option.flatMap(entry.row, row => Record.get(causes, row.item.id))

		const crashResult = pipe(
			entry.crash,
			Option.filter(crash => !crash.steady),
			Option.map(crash => {
				const isOom = Option.contains(crash.reason, OUT_OF_MEMORY)
				const plain = isOom ? Option.some('Out of memory') : logCause
				const detail = crashDetail(crash, {isOom, plain})
				const reason = Option.getOrElse(plain, () =>
					Option.getOrElse(crash.reason, Function.constant('Keeps restarting'))
				)
				return {
					fault: Option.some(
						ActiveServiceFault.make({app: entry.key, at: crash.at, kind: 'crash', reason, since: crash.since, version})
					),
					notice: Notice.make({
						...shared,
						body: Array.join(
							[`${String.capitalize(timesOf(crash.restarts))} this hour`, ...Option.toArray(detail)],
							', '
						),
						level: 'time-sensitive',
						title: Option.match(plain, {
							onNone: () => `${entry.title} keeps restarting`,
							onSome: cause => `${entry.title}: ${cause}`
						})
					})
				}
			})
		)

		const troubleResult = pipe(
			entry.row,
			Option.flatMap(row => (row.stale ? Option.none() : row.trouble)),
			Option.map(found => {
				const reason = Option.getOrElse(logCause, Function.constant(found.reason))
				const since = momentOf(found.since, now)
				const body =
					reason === STOPPED_CLEAN
						? `Stopped since ${since}`
						: Option.match(found.restarts, {
								onNone: () => `Since ${since}`,
								onSome: restarts => `${countOf(restarts, 'restart', 'restarts')} this hour · since ${since}`
							})
				return {
					fault: Option.some(
						ActiveServiceFault.make({app: entry.key, at: now, kind: 'down', reason, since: found.since, version})
					),
					notice: Notice.make({...shared, body, level: 'time-sensitive', title: downTitle(entry.title, reason)})
				}
			})
		)

		const addressResult = Option.map(
			entry.key === 'proxy' ? proxyAddress : Option.flatMap(entry.row, row => Record.get(appAddresses, row.item.id)),
			found => ({
				fault: Option.some(
					ActiveServiceFault.make({
						app: entry.key,
						at: now,
						kind: 'address',
						reason: found.reason,
						since: found.since,
						version
					})
				),
				notice: Notice.make({
					...shared,
					body: found.reason,
					level: 'time-sensitive',
					title: entry.key === 'proxy' ? 'Proxy could not load exposures' : `${entry.title} is unreachable`
				})
			})
		)

		const steady = Option.exists(entry.crash, Struct.get('steady'))
		return pipe(
			crashResult,
			Option.orElse(() => troubleResult),
			Option.orElse(() => addressResult),
			Option.getOrElse(() => ({
				fault: Option.none<ActiveServiceFault>(),
				notice: Notice.make({
					...shared,
					body: steady ? `No restart for ${spanOf(LOOP.steady)}.` : 'Running normally.',
					level: 'passive',
					replaces: true,
					title: steady ? `${entry.title} is stable again` : `${entry.title} is back`
				})
			}))
		)
	})
	return {
		faults: ActiveFaults.make({
			apps: pipe(services, Array.map(Struct.get('fault')), Array.getSomes),
			disk: state.disksRead && Option.isSome(state.disk),
			ram: state.ramRead !== false && Option.isSome(state.ram)
		}),
		notices: [
			...Array.map(services, Struct.get('notice')),
			machineNotice(
				'ram',
				{
					body: Option.map(
						state.ram,
						ram => `${percentOf(ram.share)} of ${gigabytes(ram.total)} in use for ${spanOf(PRESSURE.sustained)}.`
					),
					clearedBody: `Below ${percentOf(PRESSURE.ram)} again.`,
					clearedTitle: 'RAM is back to normal',
					title: `RAM above ${percentOf(PRESSURE.ram)}`
				},
				{read: state.ramRead !== false}
			),
			machineNotice(
				'disk',
				{
					body: Option.map(
						state.disk,
						disk => `${fullIn(disk.left)} · ${percentOf(disk.share)} used · grew ${gigabytes(disk.grew)} today`
					),
					clearedBody: 'No longer filling within a day.',
					clearedTitle: 'Disk has room again',
					title: 'Disk filling up'
				},
				{read: state.disksRead}
			)
		]
	}
}

export function deployNotices(state: Parameters<typeof deployAlerts>[0]) {
	return deployAlerts(state).notices
}
