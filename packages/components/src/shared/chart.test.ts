import {assert, it} from '@effect/vitest'

import {Array, DateTime, Duration, Option, pipe} from 'effect'

import {
	PERCENT,
	axisPosition,
	gapSpans,
	historyChart,
	historyPoints,
	mirrorSpans,
	pointNear,
	pointReadout,
	stackedChart,
	stepPoint,
	tracePaths
} from '#src/shared/chart.ts'

function time(minute: number) {
	return DateTime.makeUnsafe(minute * 60_000)
}
const now = time(60)

function reading(from: number, to: number, value: number) {
	return {from: time(from), time: time(to), value: Option.some(value)}
}

it('scales stacked groups by their totals and reads only the sources in the selected group', () => {
	const chart = stackedChart({
		bins: [
			{at: 1, label: '1 Dec', title: '1 Dec · 2 saves', values: [0, 2]},
			{at: 5, label: '5 Dec', title: '5 Dec · 4 saves', values: [1, 3]}
		],
		label: 'Saves by date and source',
		pointKey: 'queue',
		series: [
			{color: 'white', label: 'X'},
			{color: 'orange', label: 'Web'}
		],
		summary: '1 Dec – 5 Dec',
		title: '6 saves'
	})
	assert.deepStrictEqual(
		Array.map(chart.columns, column => Array.map(column.stack, segment => segment.height)),
		[[50], [25, 75]]
	)
	assert.deepStrictEqual(
		Option.map(pointNear(chart.points, 75), point => pointReadout(point, chart.max)),
		Option.some({left: 75, marks: [], time: '5 Dec · 4 saves', values: ['X 1', 'Web 3']})
	)
	assert.deepStrictEqual(
		Option.map(pointNear(chart.points, 25), point => pointReadout(point, chart.max)),
		Option.some({left: 25, marks: [], time: '1 Dec · 2 saves', values: ['Web 2']})
	)
})

it('aligns timestamps and restarts to the same trailing hour', () => {
	assert.strictEqual(axisPosition(time(15), now), 25)
	assert.deepStrictEqual(
		historyChart({now, plot: 136, readings: [], restarts: [time(-1), time(15), time(60), time(61)], unit: '%'})
			.restarts,
		[25, 100]
	)
})

it('clips a point at the left of the hour and leaves unread intervals blank', () => {
	const readings = [
		reading(-15, 15, 20),
		{from: time(15), time: time(30), value: Option.none()},
		reading(30, 45, 0),
		reading(45, 60, 50)
	]
	assert.strictEqual(tracePaths(readings, now, PERCENT).line, 'M0 80H25M50 100H75V50H100')
})

it('rounds a scale up to a step of four whose gridlines read plainly', () => {
	assert.deepStrictEqual(
		Array.map(
			[1.4, 0.8, 88, 0],
			peak => historyChart({now, plot: 136, readings: [reading(0, 60, peak)], restarts: [], unit: '%'}).max
		),
		[2, 0.8, 100, 1]
	)
})

it('steps a count chart in whole calls', () => {
	const chart = historyChart({now, plot: 136, readings: [reading(0, 60, 1)], restarts: [], unit: ''})
	assert.strictEqual(chart.max, 4)
	assert.deepStrictEqual(
		Array.map(chart.levels, item => item.label),
		['3', '2', '1']
	)
})

it('labels a prefixed chart with its prefix and keeps fractional steps', () => {
	const chart = historyChart({now, plot: 136, prefix: '$', readings: [reading(0, 60, 1)], restarts: [], unit: ''})
	assert.strictEqual(chart.max, 1)
	assert.deepStrictEqual(
		Array.map(chart.levels, item => item.label),
		['$0.75', '$0.5', '$0.25']
	)
})

it('drives the path, the gridlines, the peak and the end from one scale', () => {
	const chart = historyChart({
		now,
		plot: 136,
		readings: [reading(0, 30, 1.4), reading(30, 60, 0.5)],
		restarts: [],
		unit: '%'
	})
	assert.strictEqual(chart.max, 2)
	assert.deepStrictEqual(
		Array.map(chart.levels, item => item.label),
		['1.5%', '1%', '0.5%']
	)
	assert.deepStrictEqual(chart.peak, {left: 25, top: 30})
	assert.deepStrictEqual(chart.end, {left: 100, top: 75, value: '0.5%'})
	assert.strictEqual(chart.paths.line, 'M0 30H50V75H100')
})

it('hides a gridline label that would touch the end label', () => {
	const chart = historyChart({
		now,
		plot: 136,
		readings: [reading(0, 60, 1.4), reading(59, 60, 1)],
		restarts: [],
		unit: '%'
	})
	assert.deepStrictEqual(
		Array.map(chart.levels, item => item.hidden),
		[false, true, false]
	)
})

it('finds the blank stretches between traced intervals', () => {
	assert.deepStrictEqual(
		gapSpans([
			{left: 10, right: 20},
			{left: 20, right: 40}
		]),
		[
			{left: 0, right: 10},
			{left: 40, right: 100}
		]
	)
})

it('keeps neighbouring labels only when the painted plot separates them', () => {
	const readings = [reading(0, 59, 1.4), reading(59, 60, 0.8)]
	function labelsAt(plot: number) {
		return pipe(
			historyChart({now, plot, readings, restarts: [], unit: '%'}).levels,
			Array.filter(level => !level.hidden),
			Array.map(level => level.label)
		)
	}
	assert.deepStrictEqual(labelsAt(0), [])
	assert.deepStrictEqual(labelsAt(102.5), ['1.5%', '0.5%'])
	assert.deepStrictEqual(labelsAt(200), ['1.5%', '1%', '0.5%'])
})

it('projects the same readings and recent restart into different rolling windows without bridging gaps', () => {
	const options = {
		now,
		plot: 136,
		readings: [reading(-30, 0, 100), reading(0, 15, 60), reading(30, 45, 50)],
		restarts: [time(30)],
		unit: '%'
	}
	const longer = historyChart({...options, duration: Duration.hours(2)})
	const hourly = historyChart(options)
	assert.deepStrictEqual(longer.restarts, [75])
	assert.deepStrictEqual(hourly.restarts, [50])
	assert.deepStrictEqual(gapSpans(hourly.segments), [
		{left: 25, right: 50},
		{left: 75, right: 100}
	])
	assert.deepStrictEqual(gapSpans(longer.segments), [
		{left: 0, right: 25},
		{left: 62.5, right: 75},
		{left: 87.5, right: 100}
	])
	assert.strictEqual(longer.max, 100)
	assert.strictEqual(hourly.max, 80)
})

const pointHistory = {
	empty: 'No CPU readings',
	now,
	pointKey: 'cpu',
	pointLabel: 'CPU',
	restarts: [],
	ruler: [],
	summary: '',
	title: 'CPU',
	unit: '%'
} as const

it('steps only through recorded sample instants and skips a missing reading', () => {
	const points = historyPoints({
		...pointHistory,
		readings: [
			{...reading(5, 15, 2.41783), approximate: true, at: time(10)},
			{from: time(15), time: time(30), value: Option.none()},
			reading(40, 60, 0)
		]
	})
	const left = Option.getOrThrow(pointNear(points, 0))
	const right = Option.getOrThrow(pointNear(points, 100))
	assert.strictEqual(left.at, DateTime.toEpochMillis(time(10)))
	assert.strictEqual(right.left, 100)
	assert.strictEqual(Option.getOrThrow(pointNear(points, 50)).at, left.at)
	assert.strictEqual(Option.getOrThrow(stepPoint(points, left.at, false)).at, left.at)
	assert.strictEqual(Option.getOrThrow(stepPoint(points, right.at, false)).at, left.at)
	assert.strictEqual(Option.getOrThrow(stepPoint(points, right.at, true)).at, right.at)
	assert.deepStrictEqual(pointReadout(left, 100).values, ['CPU ~2.41783%'])
	assert.deepStrictEqual(pointReadout(right, 100).values, ['CPU 0%'])
})

it('reads the containing bucket until its end, without pulling a value across a gap', () => {
	const sampledAt = time(40.5)
	const duration = Duration.minutes(3.25)
	const points = historyPoints({
		...pointHistory,
		duration,
		now: sampledAt,
		pointLabel: 'Cost',
		pointPrefix: '$',
		readings: [
			{...reading(37, 38, 3), at: time(37), bucket: true},
			{...reading(38, 39, 9), at: time(38), bucket: true},
			{at: time(39), bucket: true, from: time(39), time: time(40), value: Option.none()},
			{...reading(40, 40.5, 0), at: time(40), bucket: true}
		],
		unit: ''
	})
	function valueAt(minute: number) {
		return pipe(
			pointNear(points, axisPosition(time(minute), sampledAt, duration)),
			Option.map(point => pointReadout(point, 100).values),
			Option.getOrUndefined
		)
	}
	assert.deepStrictEqual(valueAt(37 + 5 / 6), ['Cost $3'])
	assert.deepStrictEqual(valueAt(38), ['Cost $9'])
	assert.isUndefined(valueAt(39))
	assert.isUndefined(valueAt(39.5))
	assert.deepStrictEqual(valueAt(40.5), ['Cost $0'])
	assert.strictEqual(Option.getOrThrow(Array.head(points)).at, DateTime.toEpochMillis(time(37)))
	assert.strictEqual(Option.getOrThrow(Array.head(points)).left, 0)
})

it('keeps the recorded time and value as the live window moves', () => {
	const at = DateTime.makeUnsafe(59 * 60_000 + 123)
	const readings = [{...reading(50, 59, 5), time: at}, reading(59, 60, 10)]
	const short = historyPoints({...pointHistory, duration: Duration.minutes(10), now: time(59.5), readings})
	const long = historyPoints({...pointHistory, duration: Duration.days(30), now: time(60.5), readings})
	const before = pointReadout(Option.getOrThrow(Array.head(short)), 100)
	const after = pointReadout(Option.getOrThrow(Array.head(long)), 100)
	assert.notStrictEqual(before.left, after.left)
	assert.strictEqual(before.time, '1970-01-01 00:59:00.123 UTC')
	assert.strictEqual(after.time, before.time)
	assert.deepStrictEqual(after.values, before.values)
	assert.lengthOf(short, 1)
	assert.lengthOf(long, 2)
})

it('places percent stacks only in their sampled intervals and keeps the physical 100% scale', () => {
	const chart = stackedChart({
		bins: [
			{at: 50 * 60_000, from: 49 * 60_000, values: [27, 0]},
			{at: 52 * 60_000, from: 51 * 60_000, values: [12, 8]},
			{at: 59 * 60_000, from: 58 * 60_000, values: [0, 0]}
		],
		label: 'CPU',
		pointKey: 'cpu',
		series: [
			{color: 'blue', label: 'App'},
			{color: 'gray', label: 'System'}
		],
		summary: '0–100%',
		title: 'CPU',
		window: {duration: Duration.minutes(10), empty: 'No readings', now, ruler: ['−10m', 'now']}
	})
	assert.strictEqual(chart.max, 100)
	assert.lengthOf(chart.columns, 2)
	assert.deepStrictEqual(
		Array.map(chart.columns[0]?.stack ?? [], band => band.height),
		[12, 8]
	)
	assert.isTrue(Option.isNone(pointNear(chart.points, 50)))
	assert.deepStrictEqual(pointReadout(Option.getOrThrow(pointNear(chart.points, 15)), 100).values, [
		'App 12%',
		'System 8%'
	])
	assert.deepStrictEqual(pointReadout(Option.getOrThrow(pointNear(chart.points, 85)), 100).values, [
		'App 0%',
		'System 0%'
	])
})

it('stacks a slot’s bars outward from the centre line and starts the next slot over', () => {
	const spans = mirrorSpans([
		{color: 'blue', opacity: 1, x: 0, y: 0.25},
		{color: 'gray', opacity: 1, x: 0, y: 0.5},
		{color: 'blue', opacity: 0.5, x: 1, y: 0.4},
		{color: 'gray', opacity: 0.5, x: 1, y: 0.9}
	])
	assert.deepStrictEqual(
		Array.map(spans, span => [span.x, span.from, span.to]),
		[
			[0, 0, 0.25],
			[0, 0.25, 0.75],
			[1, 0, 0.4],
			[1, 0.4, 1]
		]
	)
})
