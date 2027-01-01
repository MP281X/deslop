import {Array, DateTime, Duration, Function, Number, Option, Record, Struct, pipe} from 'effect'

import {dayOf as dateOf, durationOf} from '@deslop/components/format'
import {Hour} from '@deslop/components/wall'
import {BATTERY_DAYS} from '@deslop/runtime/shared/battery'
import type {BatteryReport} from '@deslop/runtime/shared/battery'

import type {BatteryDay} from './contract.ts'

import {usualBefore} from '#telemetry/quarters.ts'
import {BASELINE_DAYS, isReliablySlow} from '#telemetry/shared.ts'

// How many days a chart draws, today the last: all but the week the first is held against.
const DRAWN_DAYS = BATTERY_DAYS - BASELINE_DAYS
// A report covers yesterday, and comes once the app next runs.
const RECENT_DAYS = 2
const DAY_MS = Duration.toMillis('1 day')
// Less than this over its usual warms no phone, however many times the usual it is.
const LEAST = Duration.minutes(1)

function dayAt(millis: number) {
	return Math.floor(millis / DAY_MS)
}

// By the machine's clock, as its owner's day begins before or after the one in UTC.
function todayAt(now: DateTime.Utc) {
	const here = DateTime.setZone(now, DateTime.zoneMakeLocal())
	return dayAt(DateTime.toEpochMillis(now) + DateTime.zonedOffset(here))
}

// The last day too long ago for any chart.
export function goneBy(now: DateTime.Utc) {
	return todayAt(now) - BATTERY_DAYS
}

// The day a report covers most of: that of its middle, so one from midnight to midnight is the phone's own day in any zone.
export function dayOf(report: BatteryReport) {
	return dayAt((DateTime.toEpochMillis(report.start) + DateTime.toEpochMillis(report.end)) / 2)
}

// Its noon, which every zone near reads as the same date.
function noonOf(day: number) {
	return DateTime.makeUnsafe((day + 0.5) * DAY_MS)
}

// One app's last thirty days, and the newest of them where it was at work unseen far longer than in the week before.
export function batteryOf(told: readonly BatteryDay[], now: DateTime.Utc) {
	const today = todayAt(now)
	const byDay = Record.fromIterableBy(told, found => `${found.day}`)
	const unseen = Record.getSomes(Record.map(byDay, Struct.get('background')))
	function jumpOf(day: number) {
		return Option.filter(
			Option.all({
				background: Record.get(unseen, `${day}`),
				usual: usualBefore(
					Array.makeBy(BASELINE_DAYS, ago =>
						pipe(unseen, Record.get(`${day - Number.increment(ago)}`), Option.toArray, Array.map(Duration.toMillis))
					)
				)
			}),
			found =>
				isReliablySlow(found.background, Option.some(found.usual), 1) &&
				Duration.isGreaterThanOrEqualTo(found.background, Duration.sum(found.usual, LEAST))
		)
	}
	const days = Array.makeBy(DRAWN_DAYS, at => today - Number.decrement(DRAWN_DAYS) + at)
	return {
		jump: pipe(
			told,
			Array.last,
			Option.filter(newest => newest.day >= today - RECENT_DAYS),
			Option.flatMap(newest =>
				Option.map(jumpOf(newest.day), found => {
					const day = noonOf(newest.day)
					// Days ago at most, so its year goes unsaid.
					return {...found, date: dateOf(day, day)}
				})
			)
		),
		measures: Array.flatMap(
			[
				{key: 'background', words: 'iPhone background'},
				{key: 'processor', words: 'iPhone CPU'},
				{key: 'graphics', words: 'iPhone GPU'}
			] as const,
			measure => {
				const spent = Array.map(days, day =>
					pipe(Record.get(byDay, `${day}`), Option.flatMap(Struct.get(measure.key)), Option.map(Duration.toMillis))
				)
				const known = Array.getSomes(spent)
				if (Array.isReadonlyArrayEmpty(known)) return []
				const most = Array.reduce(known, 0, Number.max)
				const peak = Hour.peakIndex(spent)
				return [
					{
						figure: `${durationOf(Duration.millis(Number.sumAll(known) / known.length))} a day`,
						from: Option.some(dateOf(noonOf(today - Number.decrement(DRAWN_DAYS)), now)),
						hours: Array.map(days, (day, at) => {
							const time = Option.flatten(Array.get(spent, at))
							return Hour.make({
								at: Option.some(noonOf(day)),
								health: measure.key === 'background' && Option.isSome(jumpOf(day)) ? 'odd' : 'fine',
								much: Option.match(time, {
									onNone: Function.constant(0),
									onSome: value => (value > 0 ? Hour.full(value / most) : 0)
								}),
								peak: Option.contains(peak, at),
								value: Option.map(time, value => durationOf(Duration.millis(value)))
							})
						}),
						words: measure.words
					}
				]
			}
		)
	}
}
