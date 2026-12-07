import {Array, Boolean, DateTime, Duration, Function, Number, Option, Order, Record, String, pipe} from 'effect'

import {SLOTS, bars, momentOf} from '#src/shared/board.ts'
import type {HistoryOptions} from '#src/shared/components.ts'
import type {Absent} from '#src/shared/model.ts'
import {colors, styles} from '#src/shared/styles.ts'

const STEPS = [1, 2, 2.5, 5, 10]

const HOUR = Duration.hours(1)

export const PERCENT = 100

export type Reading = {
	from: DateTime.Utc
	time: DateTime.Utc
	value: Option.Option<number>
	// A reading can name its recorded time separately from the end of its drawn interval.
	at?: DateTime.Utc | Absent
	approximate?: boolean | Absent
	bucket?: boolean | Absent
}
type Segment = {left: number; right: number; value: number}

// Every trace and marker maps timestamps onto the same rolling window.
export function axisPosition(at: DateTime.Utc, now: DateTime.Utc, duration = HOUR) {
	return (1 - (DateTime.toEpochMillis(now) - DateTime.toEpochMillis(at)) / Duration.toMillis(duration)) * 100
}

export function restartPositions(restarts: readonly DateTime.Utc[], now: DateTime.Utc, duration = HOUR) {
	return pipe(
		restarts,
		Array.map(at => axisPosition(at, now, duration)),
		Array.filter(Number.between({maximum: 100, minimum: 0}))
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

type PointSeries = {label: string; prefix?: string | Absent; readings: readonly Reading[]; unit: string}
export type SamplePoint = {
	at: number
	left: number
	span?: {left: number; right: number; openEnd?: true}
	time?: string
	values: readonly {label: string; text: string; value?: number}[]
}

function readingSpan(reading: Reading, now: DateTime.Utc, duration: Duration.Duration) {
	return {
		left: Number.max(0, axisPosition(reading.from, now, duration)),
		right: Number.min(PERCENT, axisPosition(reading.time, now, duration))
	}
}

// Join on the recorded instant, never the painted step or the nearest value in another series.
export function historyPoints(options: HistoryOptions): SamplePoint[] {
	const series: readonly PointSeries[] = [
		{label: options.pointLabel, prefix: options.pointPrefix, readings: options.readings, unit: options.unit}
	]
	const now = options.now
	const duration = options.duration ?? HOUR

	return pipe(
		series,
		Array.flatMap((line, index) =>
			pipe(
				line.readings,
				Array.map(reading => {
					const instant = reading.at ?? reading.time
					const span = Boolean.match(reading.bucket === true, {
						onFalse: Function.constUndefined,
						onTrue: () => ({...readingSpan(reading, now, duration), openEnd: true as const})
					})
					const left = span?.left ?? axisPosition(instant, now, duration)
					return pipe(
						reading.value,
						Option.filter(
							() =>
								Number.between(left, {maximum: PERCENT, minimum: 0}) && (span === undefined || span.right > span.left)
						),
						Option.map(value => ({
							at: DateTime.toEpochMillis(instant),
							index,
							left,
							span,
							text: `${Boolean.match(reading.approximate === true, {onFalse: Function.constant(''), onTrue: Function.constant('~')})}${line.prefix ?? ''}${value}${line.unit}`,
							value
						}))
					)
				}),
				Array.getSomes
			)
		),
		Array.groupBy(point => String.String(point.at)),
		Record.values,
		Array.map(group => {
			const first = Array.headNonEmpty(group)
			const byIndex = Record.fromIterableBy(group, point => String.String(point.index))
			return {
				at: first.at,
				left: first.left,
				...(first.span !== undefined && {span: first.span}),
				values: Array.map(series, (line, index) =>
					pipe(
						byIndex,
						Record.get(String.String(index)),
						Option.match({
							onNone: () => ({label: line.label, text: '—'}),
							onSome: point => ({label: line.label, text: point.text, value: point.value})
						})
					)
				)
			} satisfies SamplePoint
		}),
		Array.sort(Order.mapInput(Number.Order, (point: SamplePoint) => point.at))
	)
}

export function pointNear(points: readonly SamplePoint[], left: number) {
	return Array.reduce(points, Option.none<SamplePoint>(), (nearest, point) => {
		if (point.span !== undefined && !Number.between(left, {maximum: point.span.right, minimum: point.span.left})) {
			return nearest
		}
		// Buckets end at the next bucket's start, except at the visible right edge.
		if (point.span?.openEnd === true && left === point.span.right && left < PERCENT) return nearest
		return pipe(
			nearest,
			Option.exists(previous => Math.abs(previous.left - left) <= Math.abs(point.left - left)),
			Boolean.match({onFalse: () => Option.some(point), onTrue: () => nearest})
		)
	})
}

export function pointReadout(point: SamplePoint, max: number) {
	const time =
		point.time ??
		pipe(
			DateTime.formatIso(DateTime.makeUnsafe(point.at)),
			String.replace('T', ' '),
			String.replace(/(?:\.000)?Z$/u, ' UTC')
		)
	return {
		left: point.left,
		marks: Array.flatMap(point.values, item =>
			Option.toArray(
				Option.map(Option.fromUndefinedOr(item.value), value => ({label: item.label, top: level(value, max)}))
			)
		),
		time,
		values: Array.map(point.values, item => `${item.label} ${item.text}`)
	}
}

// Two significant figures at most, so a label stays short.
function labelled(value: number, unit: string) {
	return `${Number.round(
		value,
		Boolean.match(value === 0, {
			onFalse: () => Number.max(0, 1 - Math.floor(Math.log10(Math.abs(value)))),
			onTrue: Function.constant(0)
		})
	)}${unit}`
}

export type StackedOptions = {
	bins: readonly {at: number; from?: number; label?: string; title?: string; values: readonly number[]}[]
	label: string
	pointKey: string
	series: readonly {color: string; focus?: boolean; id?: string; label: string; opacity?: number}[]
	summary: string
	title: string
	window?: {duration: Duration.Duration; empty: string; now: DateTime.Utc; ruler: readonly string[]}
}

// Counts have equal-width groups; percentages follow the measured intervals on a continuous 0–100% scale.
export function stackedChart(options: StackedOptions) {
	const window = options.window
	const max = Boolean.match(window === undefined, {
		onFalse: Function.constant(PERCENT),
		onTrue: () => Array.reduce(options.bins, 1, (size, bin) => Number.max(size, Number.sumAll(bin.values)))
	})
	const columns = Array.flatMap(options.bins, (bin, index) => {
		const span = Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(window), range => ({
				left: Number.max(0, axisPosition(DateTime.makeUnsafe(bin.from ?? bin.at), range.now, range.duration)),
				right: Number.min(PERCENT, axisPosition(DateTime.makeUnsafe(bin.at), range.now, range.duration))
			}))
		)
		if (span !== undefined && span.right <= span.left) return []
		const values = Array.flatMap(options.series, (series, i) => {
			const count = bin.values[i]
			if (count === undefined || count < 0 || (window === undefined && count === 0)) return []
			return [{...series, count, height: (count / max) * PERCENT, key: series.id ?? series.label}]
		})
		const point: SamplePoint = {
			at: bin.at,
			left: span?.right ?? ((index + 0.5) / options.bins.length) * PERCENT,
			...(span !== undefined && {span}),
			...(bin.title !== undefined && {time: bin.title}),
			values: Array.map(values, segment => ({
				label: segment.label,
				text: Boolean.match(window === undefined, {
					onFalse: () => labelled(segment.count, '%'),
					onTrue: () => String.String(segment.count)
				})
			}))
		}
		return [{label: bin.label ?? '', point, stack: Array.filter(values, segment => segment.count > 0)}]
	})
	return {
		columns,
		max,
		points: Array.map(columns, column => column.point),
		ruler: Option.match(Option.fromUndefinedOr(window), {
			onNone: () => Array.map(columns, column => ({key: String.String(column.point.at), label: column.label})),
			onSome: range => Array.map(range.ruler, label => ({key: label, label}))
		})
	}
}

export const stackedStyles = {
	axis: {...styles.scale, flex: 1, minWidth: 0, textAlign: 'center'},
	bar: {borderRadius: 2, maxWidth: 26, width: '63%'},
	card: {...styles.tile, display: 'flex', flexDirection: 'column', margin: 0},
	column: {
		alignItems: 'center',
		display: 'flex',
		flex: 1,
		flexDirection: 'column-reverse',
		height: '100%',
		minWidth: 0
	},
	head: {...styles.overlineLine, flexWrap: 'wrap'},
	item: {alignItems: 'center', display: 'flex', flexDirection: 'row', gap: 5, maxWidth: '100%'},
	legend: {columnGap: 10, display: 'flex', flexDirection: 'row', flexWrap: 'wrap', rowGap: 3},
	plot: {
		borderBottomColor: colors.rule,
		borderBottomWidth: 1,
		display: 'flex',
		flexDirection: 'row',
		height: 64,
		position: 'relative'
	},
	rangeBar: {width: '100%'},
	rangePlot: {borderTopColor: colors.rule, borderTopWidth: 1, height: 96},
	rangeRuler: {display: 'flex', flexDirection: 'row', justifyContent: 'space-between'},
	ruler: {display: 'flex', flexDirection: 'row'},
	summary: styles.scale,
	title: styles.tileValue
} as const

export function stackedColumn(point: SamplePoint) {
	if (point.span === undefined) return stackedStyles.column
	return {
		...stackedStyles.column,
		flex: 0,
		left: `${point.span.left}%`,
		position: 'absolute',
		width: `${point.span.right - point.span.left}%`
	} as const
}

// Clip readings to the window; missing readings break a trace instead of showing a zero.
function windowed(readings: readonly Reading[], now: DateTime.Utc, duration: Duration.Duration) {
	return Array.flatMap(readings, reading => {
		const span = readingSpan(reading, now, duration)
		if (span.right <= span.left) return []
		return pipe(
			reading.value,
			Option.map(value => ({...span, value}) satisfies Segment),
			Option.toArray
		)
	})
}

export function traceSegments(readings: readonly Reading[], now: DateTime.Utc, max: number, duration = HOUR) {
	return Array.map(windowed(readings, now, duration), segment => ({
		left: segment.left,
		right: segment.right,
		y: level(segment.value, max)
	}))
}

export function tracePaths(readings: readonly Reading[], now: DateTime.Utc, max: number, duration = HOUR) {
	const paths = Array.reduce(
		traceSegments(readings, now, max, duration),
		{area: '', lastRight: -1, line: ''},
		(last, point) => {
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
		}
	)
	return {area: closeArea(paths.area), line: paths.line}
}

// The last hour's labels under a history's plot.
export const ruler = ['−60m', '−45m', '−30m', '−15m', 'now']

export type HistoryChartOptions = {
	duration?: Duration.Duration | Absent
	max?: number | Absent
	now: DateTime.Utc
	// The plot's height in pixels; labels near the end label are hidden by it.
	plot: number
	readings: readonly Reading[]
	restarts: readonly DateTime.Utc[]
	// Written before each value the chart labels, such as "$".
	prefix?: string | Absent
	unit: string
}

// One scale, the peak rounded up to a step of four, drives the path, the gridlines, the peak and the end.
export function historyChart(options: HistoryChartOptions) {
	const segments = windowed(options.readings, options.now, options.duration ?? HOUR)
	// A bare number, with neither prefix nor unit, is a count.
	const count = options.unit === '' && options.prefix === undefined
	function label(value: number) {
		return `${options.prefix ?? ''}${labelled(value, options.unit)}`
	}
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
	// The smallest 1, 2, 2.5 or 5 times a power of ten that is at least `value`; a count's steps stay whole.
	const step = Option.match(Option.fromUndefinedOr(options.max), {
		onNone: () => {
			const value = Option.match(peak, {onNone: Function.constant(0), onSome: segment => segment.value / 4})
			if (value <= 0) {
				return Boolean.match(count, {onFalse: Function.constant(0.25), onTrue: Function.constant(1)})
			}
			const power = 10 ** Math.floor(Math.log10(value))
			const found = pipe(
				STEPS,
				Array.findFirst(factor => factor * power >= value * (1 - 1e-9)),
				Option.getOrElse(Function.constant(10)),
				factor => factor * power
			)
			return Boolean.match(count, {onFalse: Function.constant(found), onTrue: () => Number.max(1, Math.ceil(found))})
		},
		onSome: max => max / 4
	})
	const max = step * 4
	const end = Option.map(Array.last(segments), segment => ({
		left: segment.right,
		top: level(segment.value, max),
		value: label(segment.value)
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
				hidden: options.plot <= 0 || Option.exists(end, point => (Math.abs(point.top - top) * options.plot) / 100 < 12),
				label: label(step * (3 - index)),
				top
			}
		}),
		max,
		paths: tracePaths(options.readings, options.now, max, options.duration),
		peak: Option.getOrUndefined(
			Option.map(peak, segment => ({left: (segment.left + segment.right) / 2, top: level(segment.value, max)}))
		),
		restarts: restartPositions(options.restarts, options.now, options.duration),
		segments: traceSegments(options.readings, options.now, max, options.duration)
	}
}

export type MirrorBar = {
	readonly color: string
	readonly opacity: number
	readonly x: number
	readonly y: number
	// The count the bar stands for, which the iPhone's count scale reads.
	readonly value?: number
}
export type MirrorTick = {readonly label: string; readonly x: number}

// One half of a mirrored chart as spans of its height, 0 at the centre line to 1: a slot's bars stack outward in the order given.
export function mirrorSpans(slots: readonly MirrorBar[]) {
	return Array.mapAccum(slots, {top: 0, x: -1}, (state, bar) => {
		const from = Boolean.match(bar.x === state.x, {onFalse: Function.constant(0), onTrue: Function.constant(state.top)})
		const to = Number.min(1, from + bar.y)
		return [
			{top: to, x: bar.x},
			{color: bar.color, from, opacity: bar.opacity, to, x: bar.x}
		] as const
	})[1]
}

// One stretch of a window with what was read in it: `parts` stack outward from the centre line, `text` is what the figure and the readout say.
export type SlotSpan = {
	readonly at: number
	readonly from: number
	readonly parts: readonly {readonly color: string; readonly opacity?: number; readonly value: number}[]
	readonly text: string
}

// A window's spans as one bar stack per slot of `SLOTS`: a slot shows the span that covers its middle, as bright as it was busy against the busiest slot, with `scale` the full height.
export function slotPlot(spans: readonly SlotSpan[], start: number, end: number, scale: number) {
	const width = (end - start) / SLOTS
	const range = Boolean.match(end - start > 2 * 86_400_000, {
		onFalse: Function.constant('24h'),
		onTrue: Function.constant('7d')
	})
	const found = Array.makeBy(SLOTS, index => {
		const middle = start + width * (index + 0.5)
		return {index, middle, span: Array.findLast(spans, span => span.from < middle && middle <= span.at)}
	})
	const totals = Array.map(found, entry =>
		Option.match(entry.span, {
			onNone: Function.constant(0),
			onSome: span => Number.sumAll(Array.map(span.parts, part => part.value))
		})
	)
	const busiest = Array.reduce(totals, 0, Number.max)
	return {
		bars: Array.flatMap(found, entry =>
			Option.match(entry.span, {
				onNone: Array.empty<MirrorBar>,
				onSome: span =>
					Array.flatMap(span.parts, part =>
						Array.map(
							bars(
								entry.index,
								[part],
								scale,
								Boolean.match(busiest > 0, {
									onFalse: Function.constant(0),
									onTrue: () => (totals[entry.index] ?? 0) / busiest
								})
							),
							bar => ({...bar, opacity: bar.opacity * (part.opacity ?? 1), y: Number.min(1, bar.y)})
						)
					)
			})
		),
		figures: Array.map(found, entry =>
			Option.match(entry.span, {onNone: Function.constant(''), onSome: span => span.text})
		),
		// How full each slot is, 0...1 of the scale.
		loads: Array.map(totals, total => total / scale),
		// The latest of the busiest slots, or the last when none was read.
		peak: Array.reduce(totals, SLOTS - 1, (peak, total, index) =>
			Boolean.match(total > 0 && total >= (totals[peak] ?? 0), {
				onFalse: Function.constant(peak),
				onTrue: Function.constant(index)
			})
		),
		readouts: Array.map(found, entry => {
			const time = momentOf(range, width, entry.middle)
			return Option.match(entry.span, {onNone: Function.constant(time), onSome: span => `${time} · ${span.text}`})
		})
	}
}

// The slot a time falls in.
export function slotAt(time: number, start: number, end: number) {
	return Number.clamp(Math.floor(((time - start) / (end - start)) * SLOTS), {maximum: SLOTS - 1, minimum: 0})
}

// Labels along a chart's time axis, spread over its slots.
export function slotTicks(labels: readonly string[]) {
	return Array.map(labels, (label, index) => ({
		label,
		x: Number.round((index * (SLOTS - 1)) / Number.max(1, labels.length - 1), 0)
	}))
}

// A history's readings as slots, scaled to its own gridlines.
export function historySlots(options: HistoryOptions, color: string) {
	const duration = options.duration ?? HOUR
	const end = DateTime.toEpochMillis(options.now)
	const max = historyChart({
		duration,
		max: options.max,
		now: options.now,
		plot: 0,
		prefix: options.pointPrefix,
		readings: options.readings,
		restarts: [],
		unit: options.unit
	}).max
	return {
		...slotPlot(
			Array.flatMap(options.readings, reading =>
				Option.match(reading.value, {
					onNone: Array.empty<SlotSpan>,
					onSome: value => [
						{
							at: DateTime.toEpochMillis(reading.time),
							from: DateTime.toEpochMillis(reading.from),
							parts: [{color, value}],
							text: `${Boolean.match(reading.approximate === true, {onFalse: Function.constant(''), onTrue: Function.constant('~')})}${options.pointPrefix ?? ''}${labelled(value, options.unit)}`
						}
					]
				})
			),
			end - Duration.toMillis(duration),
			end,
			max
		),
		// The slots the window's restarts fall in, where a chart draws its restart lines.
		restarts: Array.map(restartPositions(options.restarts, options.now, duration), position =>
			slotAt(position, 0, PERCENT)
		),
		ticks: slotTicks(options.ruler)
	}
}

// Stacked groups over their window as slots; an iPhone chart is always given a window, as the web's equal-width groups have none.
export function stackedSlots(options: StackedOptions, window: NonNullable<StackedOptions['window']>) {
	const chart = stackedChart(options)
	const end = DateTime.toEpochMillis(window.now)
	return {
		...slotPlot(
			Array.map(options.bins, bin => ({
				at: bin.at,
				from: bin.from ?? bin.at,
				parts: Array.flatMap(options.series, (series, index) => {
					const value = bin.values[index] ?? 0
					if (value <= 0) return []
					return [{color: series.color, ...(series.opacity !== undefined && {opacity: series.opacity}), value}]
				}),
				text: pipe(
					chart.columns,
					Array.findFirst(column => column.point.at === bin.at),
					Option.match({
						onNone: Function.constant(''),
						onSome: column =>
							pipe(
								column.point.values,
								Array.map(value => `${value.label} ${value.text}`),
								Array.join(' · ')
							)
					})
				)
			})),
			end - Duration.toMillis(window.duration),
			end,
			chart.max
		),
		restarts: Array.empty<number>(),
		ticks: slotTicks(window.ruler)
	}
}

export type SlotChart = ReturnType<typeof historySlots>
