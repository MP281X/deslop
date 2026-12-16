import {Array, DateTime, Number, Option, Order, Schema, Struct, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'

import {SLOTS} from '@deslop/components/board'
import type {MirrorTap} from '@deslop/components/web/mirror'

import type {AppId} from '#inventory/contract.ts'
import type {Board} from '#machine/screen.ts'
import {cpuAt, memoryAt} from '#machine/screen.ts'
import type {ProcessHistory} from '#metrics/contract.ts'

export type Metric = typeof Metric.Type
export const Metric = Schema.Literals(['cpu', 'memory'])
export type TimelineMetric = typeof TimelineMetric.Type
export const TimelineMetric = Schema.Literals(['cpu', 'memory', 'storage'])
export type Series = readonly Option.Option<number>[]

export function peak(points: Series) {
	return Array.reduce(points, 0, (top, point) =>
		Option.match(point, {onNone: () => top, onSome: value => Number.max(top, value)})
	)
}

export function timeline(board: Board, id: Option.Option<AppId>) {
	return {cpu: Array.map(board.moments, m => cpuAt(m, id)), memory: Array.map(board.moments, m => memoryAt(m, id))}
}

// Keep brief spikes, even in a minute with just one observation. Missing processes leave a gap.
export function processPeaks(board: Board, track: ProcessHistory) {
	const cpu = Array.makeBy(SLOTS, () => Option.none<number>())
	const memory = Array.makeBy(SLOTS, () => Option.none<number>())
	const end = DateTime.toEpochMillis(board.time)
	for (const sample of track.samples) {
		const time = DateTime.toEpochMillis(sample.time)
		if (time > end - board.slot * SLOTS && time <= end) {
			const i = Number.max(0, Math.ceil(time / board.slot) - board.first)
			Option.map(sample.cpu, value => {
				cpu[i] = Option.some(Number.max(Option.getOrUndefined(cpu[i] ?? Option.none()) ?? 0, value))
			})
			memory[i] = Option.some(Number.max(Option.getOrUndefined(memory[i] ?? Option.none()) ?? 0, sample.memory))
		}
	}
	return {cpu, memory}
}

class Sort extends Schema.Class<Sort, {readonly brand: unique symbol}>('deploy/Sort')({
	ascending: Schema.Boolean,
	metric: Metric
}) {}
export function ranked<A extends Record<Metric, Series>>(
	rows: readonly A[],
	sort: {readonly ascending: boolean; readonly metric: Metric}
) {
	return pipe(
		rows,
		Array.map(row => ({maximum: peak(row[sort.metric]), row})),
		Array.sortWith(Struct.get('maximum'), sort.ascending ? Number.Order : Order.flip(Number.Order)),
		Array.map(Struct.get('row'))
	)
}

// A disk measurement belongs to the whole machine. CPU and RAM can identify
// the highest observed process in the expanded workload at this minute.
export function contributor(
	rows: readonly (Record<Metric, Series> & {readonly key: string})[],
	metric: TimelineMetric,
	index: number
) {
	if (metric === 'storage') return Option.none<string>()
	return pipe(
		rows,
		Array.reduce({key: Option.none<string>(), value: 0}, (best, row) => {
			const value = Option.getOrUndefined(row[metric][index] ?? Option.none()) ?? 0
			return value > best.value ? {key: Option.some(row.key), value} : best
		}),
		Struct.get('key')
	)
}

export function peakPick(row: Record<Metric, Series>, metric: TimelineMetric) {
	const primary = metric === 'memory' ? 'memory' : 'cpu'
	const other = primary === 'cpu' ? 'memory' : 'cpu'
	const chosen = peak(row[primary]) > 0 || Array.every(row[other], Option.isNone) ? primary : other
	return pipe(
		row[chosen],
		Array.findFirstIndex(Option.contains(peak(row[chosen]))),
		Option.map(index => ({index, metric: chosen}) as const)
	)
}

export type Message = typeof Message.Type
export const Message = UiSchema.TaggedEnum({
	Pick: {metric: TimelineMetric, process: Schema.Option(Schema.String), slot: Schema.Int},
	Sort: {metric: Metric}
})

// The overview follows just the expanded workload. A late frame belongs to the old selection.
export const Monitor = Component.define({
	message: Message,
	model: Schema.Struct({
		metric: TimelineMetric,
		process: Schema.Option(Schema.String),
		slot: Schema.Option(Schema.Int),
		sort: Schema.Option(Sort)
	}),
	name: 'DeployMonitor',
	props: Schema.Struct({first: Schema.Int}),
	restore: false
}).make({
	init: () => ({metric: 'cpu' as const, process: Option.none(), slot: Option.none(), sort: Option.none()}),
	parts: (p, model) => ({
		...model,
		focus: p.part((el, key: string, at: {index: number; metric: TimelineMetric}) =>
			el.on('click', Message.Pick({metric: at.metric, process: Option.some(key), slot: p.props.first + at.index}))
		),
		index: pipe(
			model.slot,
			Option.map(slot => slot - p.props.first),
			Option.filter(i => i >= 0 && i < SLOTS),
			Option.getOrElse(() => Number.decrement(SLOTS))
		),
		order: p.part((el, metric: Metric) => el.on('click', Message.Sort({metric}))),
		watch: p.part((el, metric: TimelineMetric, mount: Mount.Issued<MirrorTap, never, unknown, MirrorTap>) =>
			el.onMount(
				Mount.map(mount, tap => Message.Pick({metric, process: Option.none(), slot: p.props.first + tap.index}))
			)
		)
	}),
	update: {
		Pick: ($, message) =>
			$.evolve({
				metric: message.metric,
				process: message.process,
				slot: Option.liftPredicate(
					message.slot,
					slot => Option.isSome(message.process) || slot !== $.props.first + Number.decrement(SLOTS)
				)
			}),
		Sort: ($, message) =>
			$.evolve({
				sort: Option.some(
					Sort.make({
						ascending: Option.exists($.model.sort, current => current.metric === message.metric && !current.ascending),
						metric: message.metric
					})
				)
			})
	}
})
export type MonitorParts = Component.Headless.Parts<typeof Monitor>
