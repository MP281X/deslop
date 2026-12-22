import type {DateTime} from 'effect'
import {Array, Function, Number, Option, Schema, pipe} from 'effect'

import {SLOTS, momentLabel} from '@deslop/components/board'
import {READING, countOf, noneWithin, percentOf} from '@deslop/components/format'

import type {Metric, Series, TimelineMetric} from '#home/screen.ts'
import {slotPosition, storageSeries, timeline} from '#home/screen.ts'
import type {AppId} from '#inventory/contract.ts'
import type {Board} from '#machine/screen.ts'
import {HISTORY_UNAVAILABLE, boardEnd} from '#machine/screen.ts'
import {bytesLabel} from '#metrics/screen.ts'

// The machine's three measures in full words, each a share of what the machine has.
export const LOAD = {cpu: 'CPU', memory: 'Memory', storage: 'Disk'} as const

// A history's state where it is drawn: pending until its first read, failed with nothing kept, else read, which may hold no samples at all.
export type HistoryState = typeof HistoryState.Type
export const HistoryState = Schema.Literals(['failed', 'pending', 'read'])

// The axis names three moments, at the span's start and each third of it.
const TICKS = [0, SLOTS / 3, (SLOTS * 2) / 3]

function machineSeries(board: Board, metric: TimelineMetric) {
	return metric === 'storage' ? storageSeries(board) : timeline(board, Option.none())[metric]
}

// One measure over the span, headed by its peak: the machine's or an app's CPU before the machine's as a share of what the machine has, and an app's memory alone, in bytes from zero to a round step above its peak.
export function loadChart(
	board: Board,
	options: {
		readonly app: Option.Option<{readonly id: AppId; readonly metric: Metric}>
		readonly machine: {readonly diskTotal: number; readonly memoryTotal: number}
		readonly metric: TimelineMetric
		readonly restarts: readonly DateTime.Utc[]
		readonly state: HistoryState
	}
) {
	const capacity = {cpu: 100, memory: options.machine.memoryTotal, storage: options.machine.diskTotal}[options.metric]
	const whole = machineSeries(board, options.metric)
	const own = Option.map(options.app, app => timeline(board, Option.some(app.id))[app.metric])
	const lead = Option.getOrElse(own, () => whole)
	const alone = options.metric === 'memory' && Option.isSome(own)
	const read = (alone || capacity > 0) && Array.some(lead, Option.isSome)
	const highest = Array.reduce(Array.getSomes(lead), 0, Number.max)
	const power = 10 ** Math.floor(Math.log10(Number.max(highest, 1)))
	// Never under 256 MB, so a quiet app draws flat and low rather than filling its chart.
	const top = alone
		? pipe(
				[256e6, 2 * power, 5 * power],
				Array.findFirst(step => step > highest),
				Option.getOrElse(() => 10 * power)
			)
		: Number.max(capacity, 1)
	// A value as the scale names it.
	function scaled(value: number) {
		return alone ? bytesLabel(value) : percentOf(Number.clamp((value / top) * 100, {maximum: 100, minimum: 0}))
	}
	const notes = {failed: HISTORY_UNAVAILABLE, pending: READING, read: noneWithin('readings', board.range)}
	const marks = pipe(
		options.restarts,
		Array.map(at => slotPosition(board, at)),
		Array.filter(at => at >= -0.5),
		Array.map(at => Number.min(at, SLOTS - 0.5))
	)
	function amount(value: number) {
		return options.metric === 'cpu' ? percentOf(value) : bytesLabel(value)
	}
	return {
		// A reading in the measure's own unit, as a pointer on the web reads it: percent for CPU, bytes for the rest.
		amount,
		end: boardEnd(board),
		// The reading of a slot as a finger on the chart reads it.
		figure: (slot: number) =>
			Option.match(Option.flatten(Array.get(lead, slot)), {onNone: Function.constant('—'), onSome: scaled}),
		lead,
		metric: options.metric,
		note: read ? '' : notes[options.state],
		peak: read ? scaled(highest) : '',
		peakAmount: read ? amount(highest) : '',
		pending: !read && options.state === 'pending',
		read,
		restarts: marks,
		scaled,
		spoken: Array.join(
			[`Peak ${scaled(highest)}`, ...(Array.isArrayEmpty(marks) ? [] : [countOf(marks.length, 'restart', 'restarts')])],
			', '
		),
		ticks: Array.map(TICKS, slot => ({label: momentLabel(board, board.range, slot), x: slot - 0.5})),
		time: (slot: number) => momentLabel(board, board.range, slot),
		title: LOAD[options.metric],
		top,
		// The machine's CPU behind an app's; a chart about the machine, or an app's memory, stands alone.
		whole: Option.liftPredicate(whole, () => Option.isSome(own) && !alone)
	}
}
export type LoadChart = ReturnType<typeof loadChart>

// A row's history as fractions of its little chart, which tops out at two thirds of the machine so a busy app still shows its shape.
const SPARK_TOP = 60

export function sparkOf(cpu: Series) {
	if (!Array.some(cpu, Option.isSome)) return Option.none<readonly number[]>()
	return Option.some(
		Array.map(cpu, value =>
			Option.match(value, {
				onNone: Function.constant(0),
				onSome: found => Number.clamp(found / SPARK_TOP, {maximum: 1, minimum: 0})
			})
		)
	)
}
