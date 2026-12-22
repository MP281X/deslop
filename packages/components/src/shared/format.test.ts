import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Schema} from 'effect'

import {
	asciiJson,
	listOf,
	capacityFigure,
	clockIn,
	inZone,
	compactCountFormat,
	countOf,
	durationFigure,
	figureText,
	agoOf,
	isSameDay,
	memoryFigure,
	middle,
	noMatchOf,
	noneFor,
	noneOf,
	noneWithin,
	noneYetOf,
	nounOf,
	percentFigure,
	shortHash,
	spanOf,
	tickFormat,
	timesOf,
	usdFigure
} from '#src/shared/format.ts'

it('lists names as a sentence, without Intl.ListFormat, which Hermes lacks', () => {
	assert.deepStrictEqual(Array.map([[], ['SA501'], ['SA501', 'SA502'], ['SA501', 'SA502', 'SA503']], listOf), [
		'',
		'SA501',
		'SA501 and SA502',
		'SA501, SA502, and SA503'
	])
})

it('reads a 24-hour clock in the zone given, not this device’s', () => {
	const at = DateTime.makeUnsafe('2026-11-29T23:05:00Z')
	assert.deepStrictEqual([clockIn(at, 'Asia/Tokyo'), clockIn(at, 'America/New_York')], ['08:05', '18:05'])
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

it('shortens hashes to seven characters and leaves other text whole', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				'4bf92f3577b34da6a3ce929d0e0e4736',
				'00f067aa0ba902b7',
				'21aba6ae0c4f3e1b2a9d8c7f6e5d4c3b2a190807',
				'sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
				'123e4567-e89b-12d3-a456-426614174000',
				'GET /notes',
				'deadbeef',
				'1734085200000000000'
			],
			shortHash
		),
		['4bf92f3', '00f067a', '21aba6a', 'sha256:9f86d08', '123e456', 'GET /notes', 'deadbeef', '1734085200000000000']
	)
})

it('puts each unit in its slot and keeps one precision per unit', () => {
	assert.deepStrictEqual(
		Array.map(
			[
				percentFigure(0.0084),
				percentFigure(6.62),
				percentFigure(99.98),
				memoryFigure(0.4),
				memoryFigure(86.2),
				memoryFigure(5400),
				memoryFigure(150_000),
				capacityFigure(433.06),
				capacityFigure(1836.5),
				durationFigure(Duration.millis(0.2)),
				durationFigure(Duration.millis(29_520_000)),
				usdFigure(0.031),
				usdFigure(0.0004)
			],
			figureText
		),
		[
			'<0.1\u00a0%',
			'6.6\u00a0%',
			'100\u00a0%',
			'<1\u00a0MB',
			'86\u00a0MB',
			'5.4\u00a0GB',
			'150\u00a0GB',
			'433\u00a0GB',
			'1.8\u00a0TB',
			'<1\u00a0ms',
			'8.2\u00a0h',
			'$0.03',
			'<$0.01'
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
		['Just now', '5m ago', '7h ago', '2d ago', '<1\u00a0min', '45\u00a0min', '2\u00a0h\u00a003\u00a0min']
	)
})

it('keeps both ends of a long identifier', () => {
	assert.deepStrictEqual(
		[middle('dualos-local-opensandbox-wt-0e923a2-cm3ac2t', 30), middle('deploy', 30)],
		['dualos-local-ope…923a2-cm3ac2t', 'deploy']
	)
})

it('writes a short month in three letters on every engine, as the iPhone does', () => {
	const september = DateTime.makeZonedUnsafe(DateTime.makeUnsafe('2026-09-25T12:00:00Z'), {timeZone: 'Europe/Rome'})
	assert.deepStrictEqual([inZone(september, 'day'), inZone(september, 'month')], ['25 Sep', 'Sep 2026'])
})

it('keeps small chart ticks distinct at the scale of the data', () => {
	assert.deepStrictEqual(
		Array.map([0, 0.0025, 0.005, 0.0075, 0.01, 100], value => tickFormat.format(value)),
		['0', '0.0025', '0.005', '0.0075', '0.01', '100']
	)
})

it('words an empty list one way for every kind of empty', () => {
	assert.deepStrictEqual(
		[
			noneOf('exposures'),
			noneYetOf('people'),
			noMatchOf('saves'),
			noneFor('logs', '  timeout '),
			noneWithin('runs', '1h')
		],
		['No exposures', 'No people yet', 'No matching saves', 'No logs for “timeout”', 'No runs in the last 1h']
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

it('writes JSON in plain ASCII that reads back the same', () => {
	const Row = Schema.fromJsonString(Schema.Struct({plain: Schema.String, title: Schema.String}))
	const row = {plain: 'Milano "to" \\ Udine', title: 'Città “perché” 👩🏽‍🚀 — 東京'}
	const written = asciiJson(Schema.encodeSync(Row)(row))
	assert.match(written, /^[\0-\x7F]+$/u)
	assert.deepStrictEqual(Schema.decodeSync(Row)(written), row)
})
