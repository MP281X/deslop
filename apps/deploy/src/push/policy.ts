import {Array, DateTime, Duration, Function, Number, Option, String, Struct, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {capacityOf, memoryOf, percentOf, spanOf, timesOf, windowOf} from '@deslop/components/format'
import {Tile} from '@deslop/components/wall'
import {Notice, NoticeId} from '@deslop/runtime/server/notifications'

import {MACHINE} from '#inventory/contract.ts'
import type {AppStarts} from '#inventory/contract.ts'
import {OUT_OF_MEMORY, STOPPED_CLEAN} from '#inventory/shared.ts'
import type {Disk, MachineSample, Sample} from '#metrics/contract.ts'

// A crash loop: three starts within ten minutes. It holds until thirty minutes pass without a start.
export const LOOP = {before: 2, steady: Duration.minutes(30), window: Duration.minutes(10)} as const
// RAM above this share for this long, or a disk that fills within a day, is the machine running out.
export const PRESSURE = {disk: Duration.hours(24), ram: 90, sustained: Duration.minutes(10)} as const

// The newest crash loop in an app's starts of the last hour, and whether it has been steady since: starts less than thirty minutes apart carry the loop on, and once a gap of thirty minutes passed, a lone later start is not a loop.
export function crashLoop(starts: readonly DateTime.Utc[], now: DateTime.Utc) {
	const sorted = Array.sort(starts, DateTime.Order)
	return pipe(
		sorted,
		Array.findLastIndex((at, index) =>
			pipe(
				sorted,
				Array.get(Number.subtract(index, LOOP.before)),
				Option.exists(first => pipe(first, DateTime.distance(at), Duration.isLessThan(LOOP.window)))
			)
		),
		Option.map(index => ({
			steady: pipe(
				Array.drop(sorted, index),
				Array.reduce(Option.none<DateTime.Utc>(), (last, at) =>
					Option.exists(last, before =>
						pipe(before, DateTime.distance(at), Duration.isGreaterThanOrEqualTo(LOOP.steady))
					)
						? last
						: Option.some(at)
				),
				Option.exists(last => pipe(last, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(LOOP.steady)))
			)
		}))
	)
}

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

// Whether an app crashes over and over: its newest two runs both ended wrong. Updates in a row restart an app too, and nothing went wrong in them, nor in one crash among them.
export function isCrashing(stops: AppStarts[number]['stops']) {
	return (
		stops.length > 1 &&
		pipe(
			stops,
			Array.take(2),
			Array.every(stop => stop.reason !== STOPPED_CLEAN)
		)
	)
}

// The newest run something went wrong in.
function crashed(app: AppStarts[number]) {
	return Array.findFirst(app.stops, stop => stop.reason !== STOPPED_CLEAN)
}

// Each app in a crash loop, with how often it started this hour, why its last run crashed and the most memory that run held. The journal alone says it: a slow look at the services would withdraw an alert that stands.
export function crashesOf(starts: AppStarts, now: DateTime.Utc) {
	return Array.flatMap(starts, app =>
		Option.toArray(
			Option.map(crashLoop(app.at, now), loop => ({
				app: app.app,
				crashing: isCrashing(app.stops),
				memory: Option.flatMap(crashed(app), Struct.get('memory')),
				reason: Option.map(crashed(app), Struct.get('reason')),
				restarts: app.at.length,
				// One whose newest run ended with none begun since is down, not steady.
				steady:
					loop.steady &&
					!Option.exists(Array.head(app.stops), stop => !Array.some(app.at, DateTime.isGreaterThanOrEqualTo(stop.at)))
			}))
		)
	)
}

// When a disk with this much time left is full, in words.
export function fullIn(left: Duration.Duration) {
	return `Full in about ${windowOf(Duration.max(left, Duration.hours(1)))}`
}

function gigabytes(bytes: number) {
	return capacityOf(bytes / 1e9)
}

// The notices Deploy owes now: one per crashing app, replaced by a passive all-clear once it is steady, and one per resource running out, at most daily.
export function deployNotices(state: {
	readonly crashes: ReturnType<typeof crashesOf>
	readonly disk: ReturnType<typeof diskOutlook>
	// False until the disks were read once since Deploy started.
	readonly disksRead: boolean
	readonly ram: ReturnType<typeof ramShortage>
}) {
	return [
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
				body: Array.join([`${String.capitalize(timesOf(crash.restarts))} this hour`, ...Option.toArray(stopped)], ', '),
				id,
				level: 'time-sensitive',
				path,
				// Runs that ended as asked open no alert, and leave one that stands as it is.
				replaces: !crash.crashing,
				thread: 'crashes',
				title: `${appTitle(crash.app)} keeps restarting`
			})
		}),
		...Option.toArray(
			Option.map(state.ram, ram =>
				Notice.make({
					body: `${percentOf(ram.share)} of ${gigabytes(ram.total)} in use for ${spanOf(PRESSURE.sustained)}.`,
					id: NoticeId.make('machine:ram'),
					path: Option.some(Tile.address(MACHINE)),
					reopen: Option.some(Duration.days(1)),
					thread: 'machine',
					title: `RAM above ${percentOf(PRESSURE.ram)}`
				})
			)
		),
		...pipe(
			state.disk,
			Option.map(disk => `${fullIn(disk.left)} · ${percentOf(disk.share)} used · grew ${gigabytes(disk.grew)} today`),
			// Disks nobody has read yet open no alert, and leave one that stands as it is.
			Option.orElse(() => (state.disksRead ? Option.none() : Option.some(''))),
			Option.map(body =>
				Notice.make({
					body,
					id: NoticeId.make('machine:disk'),
					path: Option.some(Tile.address(MACHINE)),
					reopen: Option.some(Duration.days(1)),
					replaces: !state.disksRead,
					thread: 'machine',
					// The hours left count down in the body, which never sounds again. The receipt of an alert that stands holds this title, so the one for disks not read yet has the same.
					title: 'Disk filling up'
				})
			),
			Option.toArray
		)
	]
}
