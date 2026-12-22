import {
	Array,
	DateTime,
	Duration,
	Function,
	Number,
	Option,
	Predicate,
	Record,
	Result,
	String,
	Struct,
	pipe
} from 'effect'

import {capacityFigure, figureText, percentOf, spanOf, timesOf, windowOf} from '@deslop/components/format'
import {Notice, NoticeId} from '@deslop/runtime/server/notifications'
import {scopeLogsPath} from '@deslop/runtime/shared/activity'

import type {AppId, InventoryItem, ItemId} from '#inventory/contract.ts'
import {itemOwner, workloadName} from '#inventory/shared.ts'
import type {Disk} from '#metrics/contract.ts'

// A crash loop: three starts within ten minutes. It holds until thirty minutes pass without a start.
export const LOOP = {starts: 3, steady: Duration.minutes(30), window: Duration.minutes(10)} as const
// RAM above this share for this long, or a disk that fills within a day, is the machine running out.
export const PRESSURE = {disk: Duration.hours(24), ram: 90, sustained: Duration.minutes(10)} as const
// A disk outlook needs at least an hour of growth, and reads no more than a day back.
const GROWTH = {least: Duration.hours(1), most: Duration.hours(24)} as const

// How many of the sorted starts up to and including this one fall in the ten minutes before it.
function restartsAt(sorted: readonly DateTime.Utc[], index: number) {
	const at = sorted[index]
	if (Predicate.isUndefined(at)) return 0
	const since = DateTime.subtractDuration(at, LOOP.window)
	return pipe(sorted, Array.take(Number.increment(index)), Array.filter(DateTime.isGreaterThan(since)), Array.length)
}

// The newest crash loop in an app's starts of the last hour, and whether it has been steady since: starts less than thirty minutes apart carry the loop on, and once a gap of thirty minutes passed, a lone later start is not a loop.
export function crashLoop(starts: readonly DateTime.Utc[], now: DateTime.Utc) {
	const sorted = Array.sort(starts, DateTime.Order)
	return pipe(
		sorted,
		Array.findLastIndex((_, index) => restartsAt(sorted, index) >= LOOP.starts),
		Option.flatMap(index =>
			pipe(
				sorted,
				Array.get(index),
				Option.map(loopEnd => ({
					restarts: restartsAt(sorted, index),
					steady: pipe(
						Array.drop(sorted, Number.increment(index)),
						Array.reduce(loopEnd, (last, at) =>
							pipe(last, DateTime.distance(at), Duration.isLessThan(LOOP.steady)) ? at : last
						),
						DateTime.distance(now),
						Duration.isGreaterThanOrEqualTo(LOOP.steady)
					)
				}))
			)
		)
	)
}

// Since when RAM has stayed above its limit, carried from the last reading; a reading at or below it, or none, ends the run.
export function ramSince(
	previous: Option.Option<DateTime.Utc>,
	point: Option.Option<{at: DateTime.Utc; share: number}>
) {
	return pipe(
		point,
		Option.filter(reading => reading.share > PRESSURE.ram),
		Option.map(reading => Option.getOrElse(previous, () => reading.at))
	)
}

export type Usage = {readonly at: DateTime.Utc; readonly used: number}

// When the disks fill at the pace they grew over the last day, if that is within a day; from at least an hour of readings.
export function diskOutlook(history: readonly Usage[], disks: readonly Disk[], now: DateTime.Utc) {
	const total = pipe(disks, Array.map(Struct.get('total')), Number.sumAll)
	const used = pipe(disks, Array.map(Struct.get('used')), Number.sumAll)
	return pipe(
		history,
		Array.findFirst(reading =>
			DateTime.isGreaterThanOrEqualTo(reading.at, DateTime.subtractDuration(now, GROWTH.most))
		),
		Option.filter(
			oldest => total > 0 && pipe(oldest.at, DateTime.distance(now), Duration.isGreaterThanOrEqualTo(GROWTH.least))
		),
		Option.flatMap(oldest => {
			const grew = used - oldest.used
			const rate = grew / pipe(oldest.at, DateTime.distance(now), Duration.toMillis)
			const left = Duration.millis((total - used) / rate)
			return rate > 0 && Duration.isLessThanOrEqualTo(left, PRESSURE.disk)
				? Option.some({grew, left, share: (used * 100) / total})
				: Option.none()
		})
	)
}

// Keeps a reading every five minutes for a day, so a restart forgets the growth and a new outlook waits an hour.
export function keepUsage(history: readonly Usage[], reading: Usage) {
	const fresh = Array.filter(history, kept =>
		DateTime.isGreaterThanOrEqualTo(kept.at, DateTime.subtractDuration(reading.at, GROWTH.most))
	)
	return pipe(
		fresh,
		Array.last,
		Option.exists(last => pipe(last.at, DateTime.distance(reading.at), Duration.isLessThan(Duration.minutes(5))))
	)
		? fresh
		: Array.append(fresh, reading)
}

// Scope names a Deslop app by its unit, `deslop-<app>.service`.
function scopeSource(item: InventoryItem) {
	if (item.kind !== 'service') return Option.none<string>()
	return pipe(
		Option.getOrElse(item.unit, () => item.name),
		String.match(/^deslop-(?<app>[a-z0-9-]+)\.service$/u),
		Option.flatMap(match => Option.fromUndefinedOr(match.groups?.['app']))
	)
}

// Each app in a crash loop, named as its row is, with why it last stopped.
export function crashesOf(
	starts: readonly {readonly at: readonly DateTime.Utc[]; readonly id: AppId}[],
	items: readonly InventoryItem[],
	now: DateTime.Utc
) {
	const owners = Record.fromIterableBy(items, itemOwner)
	return Array.filterMap(starts, app =>
		Option.all({item: Option.fromUndefinedOr(owners[app.id]), loop: crashLoop(app.at, now)}).pipe(
			Option.map(found => ({
				item: found.item.id,
				name: workloadName(found.item),
				reason: Option.map(found.item.failure, Struct.get('reason')),
				restarts: found.loop.restarts,
				source: scopeSource(found.item),
				steady: found.loop.steady
			})),
			Result.fromOption(Function.constVoid)
		)
	)
}

export type Crash = {
	readonly item: ItemId
	readonly name: string
	readonly reason: Option.Option<string>
	readonly restarts: number
	// Scope's name for the app, whose logs `Open in Scope` shows.
	readonly source: Option.Option<string>
	readonly steady: boolean
}

function gigabytes(bytes: number) {
	return figureText(capacityFigure(bytes / 1e9))
}

// The notices Deploy owes now: one per crashing app, replaced by a passive all-clear once it is steady, and one per resource running out, at most daily.
export function deployNotices(state: {
	readonly crashes: readonly Crash[]
	readonly disk: Option.Option<{readonly grew: number; readonly left: Duration.Duration; readonly share: number}>
	readonly ram: Option.Option<{readonly share: number; readonly total: number}>
	readonly ramShare: Option.Option<number>
}) {
	const machine = state.ramShare.pipe(
		Option.map(share => `Machine RAM ${percentOf(share)}.`),
		Option.getOrElse(Function.constant(''))
	)
	return [
		...Array.map(state.crashes, crash => {
			const id = NoticeId.make(`crash:${crash.item}`)
			const path = Option.some(`/?app=${encodeURIComponent(crash.item)}`)
			if (crash.steady) {
				return Notice.make({
					audience: 'members',
					body: `No restart for ${spanOf(LOOP.steady)}.`,
					id,
					level: 'passive',
					path,
					replaces: true,
					thread: 'crashes',
					title: `${crash.name} is stable again`
				})
			}
			const exit = Option.match(crash.reason, {
				onNone: Function.constant(''),
				onSome: reason => ` · last exit: ${reason}`
			})
			return Notice.make({
				// Open in Scope only where Scope knows the app.
				actions: Option.some(Option.isSome(crash.source) ? 'crash' : 'mute'),
				audience: 'members',
				body: String.trim(`Restarted ${timesOf(crash.restarts)} in ${windowOf(LOOP.window)}${exit}. ${machine}`),
				id,
				level: 'time-sensitive',
				// Scope's iPhone app, at the app's logs.
				link: Option.map(crash.source, source => `scope://${scopeLogsPath(source)}`),
				path,
				thread: 'crashes',
				title: `${crash.name} keeps crashing`
			})
		}),
		...Option.toArray(
			Option.map(state.ram, ram =>
				Notice.make({
					audience: 'members',
					body: `${percentOf(ram.share)} of ${gigabytes(ram.total)} in use for ${spanOf(PRESSURE.sustained)}.`,
					id: NoticeId.make('machine:ram'),
					path: Option.some('/?page=machine'),
					reopen: Option.some(Duration.days(1)),
					thread: 'machine',
					title: `RAM above ${percentOf(PRESSURE.ram)}`
				})
			)
		),
		...Option.toArray(
			Option.map(state.disk, disk =>
				Notice.make({
					audience: 'members',
					body: `Full in about ${windowOf(Duration.max(disk.left, Duration.hours(1)))} · ${percentOf(disk.share)} used · grew ${gigabytes(disk.grew)} today`,
					id: NoticeId.make('machine:disk'),
					path: Option.some('/?page=machine'),
					reopen: Option.some(Duration.days(1)),
					thread: 'machine',
					// The hours left count down in the body, which never sounds again.
					title: 'Disk filling up'
				})
			)
		)
	]
}
