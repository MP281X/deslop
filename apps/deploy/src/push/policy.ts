import {Array, DateTime, Duration, Function, Number, Option, Record, String, Struct, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {capacityOf, memoryOf, percentOf, spanOf, timesOf, windowOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId} from '@deslop/runtime/server/notifications'
import {ActiveFault, ActiveFaults} from '@deslop/runtime/shared/faults'

import type {Release} from '#health/trouble.ts'
import {MACHINE} from '#inventory/contract.ts'
import type {AppStarts} from '#inventory/contract.ts'
import {OUT_OF_MEMORY, STOPPED_CLEAN} from '#inventory/shared.ts'
import type {Disk, MachineSample, Sample} from '#metrics/contract.ts'

const LOOP = {steady: Duration.minutes(30), window: Duration.minutes(10)} as const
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
				return {
					app: app.app,
					memory: Option.flatMap(Array.head(crashes), Struct.get('memory')),
					reason: Option.map(Array.head(crashes), Struct.get('reason')),
					restarts: app.at.length,
					since: stop.at,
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

// When a disk with this much time left is full, in words.
export function fullIn(left: Duration.Duration) {
	return `Full in about ${windowOf(Duration.max(left, Duration.hours(1)))}`
}

function gigabytes(bytes: number) {
	return capacityOf(bytes / 1e9)
}

// A missing reading keeps the same receipt without opening or withdrawing a warning.
function machineNotice(resource: string, title: string, state: {readonly read: boolean}, body: Option.Option<string>) {
	return Array.map(Option.toArray(state.read ? body : Option.some('')), text =>
		Notice.make({
			body: text,
			id: NoticeId.make(`machine:${resource}`),
			path: Option.some(Tile.address(MACHINE)),
			reopen: Option.some(Duration.days(1)),
			replaces: !state.read,
			thread: 'machine',
			title
		})
	)
}

// The alerts Deploy owes now and the active faults it shares with Scope: one per crashing app (replaced passively once steady), and one per resource running out.
export function deployAlerts(state: {
	readonly crashes: ReturnType<typeof crashesOf>
	readonly disk: ReturnType<typeof diskOutlook>
	// False until the disks were read once since Deploy started.
	readonly disksRead: boolean
	readonly ram: ReturnType<typeof ramShortage>
	readonly ramRead?: boolean
}) {
	return {
		faults: ActiveFaults.make({
			apps: Array.flatMap(state.crashes, crash =>
				crash.steady ? [] : [ActiveFault.make({app: crash.app, since: crash.since})]
			),
			disk: Option.isSome(state.disk)
		}),
		notices: [
			...Array.map(state.crashes, crash => {
				const id = NoticeId.make(`crash:${crash.app}`)
				const path = Option.some(Tile.address(crash.app))
				if (crash.steady) {
					return Notice.make({
						body: `No restart for ${spanOf(LOOP.steady)}.`,
						id,
						level: 'passive',
						path,
						replaces: true,
						thread: 'crashes',
						title: `${appTitle(crash.app)} is stable again`
					})
				}
				// Out of memory, how much it held says more than the reason.
				const stopped = pipe(
					Option.filter(crash.memory, () => Option.contains(crash.reason, OUT_OF_MEMORY)),
					Option.map(bytes => `killed at ${memoryOf(bytes / 1e6)}`),
					Option.orElse(() => Option.map(crash.reason, String.uncapitalize))
				)
				return Notice.make({
					body: Array.join(
						[`${String.capitalize(timesOf(crash.restarts))} this hour`, ...Option.toArray(stopped)],
						', '
					),
					id,
					level: 'time-sensitive',
					path,
					thread: 'crashes',
					title: `${appTitle(crash.app)} keeps restarting`
				})
			}),
			...machineNotice(
				'ram',
				`RAM above ${percentOf(PRESSURE.ram)}`,
				{read: state.ramRead !== false},
				Option.map(
					state.ram,
					ram => `${percentOf(ram.share)} of ${gigabytes(ram.total)} in use for ${spanOf(PRESSURE.sustained)}.`
				)
			),
			...machineNotice(
				'disk',
				'Disk filling up',
				{read: state.disksRead},
				Option.map(
					state.disk,
					disk => `${fullIn(disk.left)} · ${percentOf(disk.share)} used · grew ${gigabytes(disk.grew)} today`
				)
			)
		]
	}
}
