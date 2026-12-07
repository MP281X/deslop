import {Array, DateTime, Duration, Function, Number, Option, pipe} from 'effect'

import {SLOTS, bars, momentOf} from '#src/shared/board.ts'
import {HOUR, PERCENT, historyChart, labelled, restartPositions, stackedChart} from '#src/shared/chart.ts'
import type {StackedOptions} from '#src/shared/chart.ts'
import type {HistoryOptions} from '#src/shared/components.ts'

export type MirrorBar = {
	readonly color: string
	readonly opacity: number
	// The count the bar stands for, which the iPhone's count scale reads.
	readonly value: number
	readonly x: number
	readonly y: number
}
export type MirrorTick = {readonly label: string; readonly x: number}

// One half of a mirrored chart as spans of its height, 0 at the centre line to 1: a slot's bars stack outward in the order given.
export function mirrorSpans(slots: readonly MirrorBar[]) {
	return Array.mapAccum(slots, {top: 0, x: -1}, (state, bar) => {
		const from = bar.x === state.x ? state.top : 0
		const to = Number.min(1, from + bar.y)
		return [
			{top: to, x: bar.x},
			{color: bar.color, from, opacity: bar.opacity, to, x: bar.x}
		] as const
	})[1]
}

// One stretch of a window with what was read in it: `parts` stack outward from the centre line, `text` is what the figure and the readout say.
export type SlotPartOptions = {readonly color: string; readonly opacity?: number; readonly value: number}
export type SlotSpan = {
	readonly at: number
	readonly from: number
	readonly parts: readonly SlotPartOptions[]
	readonly text: string
}

// A window's spans as one bar stack per slot of `SLOTS`: a slot shows the span that covers its middle, as bright as it was busy against the busiest slot, with `scale` the full height.
export function slotPlot(spans: readonly SlotSpan[], start: number, end: number, scale: number) {
	const width = (end - start) / SLOTS
	const range = end - start > 2 * 86_400_000 ? '7d' : '24h'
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
							bars(entry.index, [part], scale, busiest > 0 ? (totals[entry.index] ?? 0) / busiest : 0),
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
			total > 0 && total >= (totals[peak] ?? 0) ? index : peak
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
							text: `${reading.approximate === true ? '~' : ''}${options.pointPrefix ?? ''}${labelled(value, options.unit)}`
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
