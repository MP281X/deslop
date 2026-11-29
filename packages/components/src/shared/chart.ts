import {Array, Boolean, DateTime, Duration, Function, Number, Option, Order, pipe} from 'effect'

const STEPS = [1, 2, 2.5, 5, 10]

export const HOUR = Duration.hours(1)
const HOUR_MS = Duration.toMillis(HOUR)

export const PERCENT = 100

export type Reading = {from: DateTime.Utc; time: DateTime.Utc; value: Option.Option<number>}
type Segment = {left: number; right: number; value: number}

// Every trace and marker maps timestamps onto exactly the same rolling hour.
export function axisPosition(at: DateTime.Utc, now: DateTime.Utc) {
	return (1 - (DateTime.toEpochMillis(now) - DateTime.toEpochMillis(at)) / HOUR_MS) * 100
}

function restartPositions(restarts: readonly DateTime.Utc[], now: DateTime.Utc) {
	return pipe(
		restarts,
		Array.map(at => axisPosition(at, now)),
		Array.filter(x => x >= 0 && x <= 100)
	)
}

function closeArea(area: string) {
	if (area === '') return area
	return `${area}V100Z`
}

// A value's distance from the top of a plot that ends at `max`.
function level(value: number, max: number) {
	return 100 - Number.clamp((value / max) * 100, {maximum: 100, minimum: 0})
}

// The readings inside the hour, clipped to it; missing readings break a trace instead of showing a zero.
function windowed(readings: readonly Reading[], now: DateTime.Utc) {
	return Array.flatMap(readings, reading => {
		const left = Number.max(0, axisPosition(reading.from, now))
		const right = Number.min(100, axisPosition(reading.time, now))
		if (right <= left) return []
		return pipe(
			reading.value,
			Option.map(value => ({left, right, value}) satisfies Segment),
			Option.toArray
		)
	})
}

export function traceSegments(readings: readonly Reading[], now: DateTime.Utc, max: number) {
	return Array.map(windowed(readings, now), segment => ({
		left: segment.left,
		right: segment.right,
		y: level(segment.value, max)
	}))
}

export function tracePaths(readings: readonly Reading[], now: DateTime.Utc, max: number) {
	const paths = Array.reduce(traceSegments(readings, now, max), {area: '', lastRight: -1, line: ''}, (last, point) => {
		if (point.left === last.lastRight) {
			return {
				area: `${last.area}V${point.y}H${point.right}`,
				lastRight: point.right,
				line: `${last.line}V${point.y}H${point.right}`
			}
		}
		return {
			area: `${closeArea(last.area)}M${point.left} 100V${point.y}H${point.right}`,
			lastRight: point.right,
			line: `${last.line}M${point.left} ${point.y}H${point.right}`
		}
	})
	return {area: closeArea(paths.area), line: paths.line}
}

// The stretches of the hour a trace leaves blank, in order.
export function gapSpans(segments: readonly {left: number; right: number}[]) {
	const spans = Array.reduce(
		segments,
		{edge: 0, spans: Array.empty<{left: number; right: number}>()},
		(last, segment) => ({edge: segment.right, spans: Array.append(last.spans, {left: last.edge, right: segment.left})})
	)
	return pipe(
		spans.spans,
		Array.append({left: spans.edge, right: 100}),
		Array.filter(span => span.right > span.left)
	)
}

// The last hour's labels under a history's plot.
export const ruler = ['−60m', '−45m', '−30m', '−15m', 'now']

// The smallest 1, 2, 2.5 or 5 times a power of ten that is at least `value`.
function niceStep(value: number) {
	if (value <= 0) return 0.25
	const power = 10 ** Math.floor(Math.log10(value))
	return pipe(
		STEPS,
		Array.findFirst(step => step * power >= value * (1 - 1e-9)),
		Option.getOrElse(Function.constant(10)),
		step => step * power
	)
}

// Two significant figures at most, so a label stays short.
function labelled(value: number, unit: string) {
	const decimals = Boolean.match(value === 0, {
		onFalse: () => Number.max(0, 1 - Math.floor(Math.log10(Math.abs(value)))),
		onTrue: Function.constant(0)
	})
	return `${Number.round(value, decimals)}${unit}`
}

export type HistoryChartOptions = {
	now: DateTime.Utc
	// The plot's height in pixels; labels near the end label are hidden by it.
	plot: number
	readings: readonly Reading[]
	restarts: readonly DateTime.Utc[]
	unit: string
}

// One scale, the peak rounded up to a step of four, drives the path, the gridlines, the peak and the end.
export function historyChart(options: HistoryChartOptions) {
	const segments = windowed(options.readings, options.now)
	const peak = Array.match(segments, {
		onEmpty: () => Option.none<Segment>(),
		onNonEmpty: entries =>
			Option.some(
				Array.max(
					entries,
					Order.mapInput(Number.Order, segment => segment.value)
				)
			)
	})
	const step = niceStep(Option.match(peak, {onNone: Function.constant(0), onSome: segment => segment.value / 4}))
	const max = step * 4
	const end = Option.map(Array.last(segments), segment => ({
		left: segment.right,
		top: level(segment.value, max),
		value: labelled(segment.value, options.unit)
	}))
	return {
		end: Option.getOrUndefined(end),
		fillTop: pipe(
			peak,
			Option.map(segment => level(segment.value, max)),
			Option.getOrElse(Function.constant(100))
		),
		levels: Array.makeBy(3, index => {
			const top = 25 * (index + 1)
			return {
				hidden: Option.match(end, {
					onNone: Function.constFalse,
					onSome: point => (Math.abs(point.top - top) * options.plot) / 100 < 12
				}),
				label: labelled(step * (3 - index), options.unit),
				top
			}
		}),
		max,
		paths: tracePaths(options.readings, options.now, max),
		peak: Option.getOrUndefined(
			Option.map(peak, segment => ({left: (segment.left + segment.right) / 2, top: level(segment.value, max)}))
		),
		restarts: restartPositions(options.restarts, options.now),
		segments: traceSegments(options.readings, options.now, max)
	}
}
