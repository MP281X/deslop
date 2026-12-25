import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration} from 'effect'

import {
	capacityOf,
	clockIn,
	compactCountFormat,
	countOf,
	durationOf,
	hourSpan,
	inZone,
	agoOf,
	isSameDay,
	memoryOf,
	noneFor,
	noneOf,
	noneWithin,
	noneYetOf,
	nounOf,
	percentOf,
	spanOf,
	timesOf,
	usdOf
} from '#src/shared/format.ts'

it('reads a 24-hour clock in the zone given, not this device’s', () => {
	const at = DateTime.makeUnsafe('2026-11-29T23:05:00Z')
	assert.deepStrictEqual([clockIn(at, 'Asia/Tokyo'), clockIn(at, 'America/New_York')], ['08:05', '18:05'])
	assert.deepStrictEqual(
		[
			hourSpan(DateTime.makeZonedUnsafe(at, {timeZone: 'Europe/Rome'})),
			hourSpan(DateTime.makeZonedUnsafe(DateTime.makeUnsafe('2026-11-29T22:05:00Z'), {timeZone: 'Europe/Rome'}))
		],
		['00–01', '23–00']
	)
})

it('compares days in the first one’s zone', () => {
	const at = DateTime.makeUnsafe('2026-11-29T23:05:00Z')
	const next = DateTime.makeUnsafe('2026-11-30T05:00:00Z')
	assert.deepStrictEqual(
		[
			isSameDay(DateTime.makeZonedUnsafe(at, {timeZone: 'America/New_York'}), next),
			isSameDay(DateTime.makeZonedUnsafe(at, {timeZone: 'Asia/Tokyo'}), next),
			isSameDay(DateTime.makeUnsafe('2025-11-30T01:00:00Z'), DateTime.makeUnsafe('2026-11-30T01:00:00Z'))
		],
		[false, true, false]
	)
})

it('writes a large count in its step, rounding up into the next', () => {
	assert.deepStrictEqual(
		Array.map([980, 1234, 7_103_058, 999_990, 2_500_000_000], value => compactCountFormat.format(value)),
		['980', '1.2K', '7.1M', '1M', '2.5B']
	)
})

it('writes each number with its unit and keeps one precision per unit', () => {
	assert.deepStrictEqual(
		[
			percentOf(0.0084),
			percentOf(6.62),
			percentOf(99.98),
			memoryOf(0.4),
			memoryOf(86.2),
			memoryOf(5400),
			memoryOf(150_000),
			capacityOf(433.06),
			capacityOf(1836.5),
			durationOf(Duration.millis(0.2)),
			durationOf(Duration.millis(29_520_000)),
			usdOf(0.031),
			usdOf(0.0004)
		],
		[
			'<0.1\u00A0%',
			'6.6\u00A0%',
			'100\u00A0%',
			'<1\u00A0MB',
			'86\u00A0MB',
			'5.4\u00A0GB',
			'150\u00A0GB',
			'433\u00A0GB',
			'1.8\u00A0TB',
			'<1\u00A0ms',
			'8.2\u00A0h',
			'$0.03',
			'<1¢'
		]
	)
})

it('writes ages and spans in the units a duration reads in', () => {
	const now = DateTime.makeUnsafe('2026-12-15T12:00:00Z')
	assert.deepStrictEqual(
		[
			...Array.map([20, 300, 7 * 3600, 2 * 86_400], seconds => agoOf(DateTime.subtract(now, {seconds}), now)),
			...Array.map([Duration.seconds(20), Duration.minutes(45), Duration.minutes(123)], spanOf)
		],
		['Just now', '5m ago', '7h ago', '2d ago', '<1\u00A0min', '45\u00A0min', '2\u00A0h\u00A003\u00A0min']
	)
})

it('writes a short month in three letters on every engine, as the iPhone does', () => {
	const september = DateTime.makeZonedUnsafe(DateTime.makeUnsafe('2026-09-25T12:00:00Z'), {timeZone: 'Europe/Rome'})
	assert.deepStrictEqual([inZone(september, 'day'), inZone(september, 'dayWithYear')], ['25 Sep', '25 Sep 2026'])
})

it('words an empty list one way for every kind of empty', () => {
	assert.deepStrictEqual(
		[noneOf('exposures'), noneYetOf('people'), noneFor('logs', '  timeout '), noneWithin('runs', '1h')],
		['No exposures', 'No people yet', 'No logs for “timeout”', 'No runs in the last 1h']
	)
})

it('gives a count its noun, one singular and every other count plural', () => {
	assert.deepStrictEqual(
		[
			countOf(0, 'leg', 'legs'),
			countOf(1, 'leg', 'legs'),
			countOf(1204, 'leg', 'legs'),
			nounOf(2, 'visitor', 'visitors')
		],
		['0 legs', '1 leg', '1,204 legs', 'visitors']
	)
})

it('says how often in words up to twice', () => {
	assert.deepStrictEqual(Array.map([1, 2, 3, 12], timesOf), ['once', 'twice', '3 times', '12 times'])
})
