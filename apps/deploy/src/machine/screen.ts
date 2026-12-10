import {Array, DateTime, Duration, Function, Number, Option, Record, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HEADROOM, SLOTS, bars} from '@deslop/components/board'
import {READY} from '@deslop/components/panes'
import type {PaneRead} from '@deslop/components/panes'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {ItemId} from '#inventory/contract.ts'
import type {AppId, Snapshot} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import type {AppSample, MachineHistory, Sample} from '#metrics/contract.ts'
import {bytesLabel} from '#metrics/screen.ts'
import type {MetricsRead} from '#metrics/screen.ts'

export const MACHINE = ItemId.make('machine')

export function machineHost(snapshot: Snapshot) {
	return pipe(
		snapshot.items,
		Array.findFirst(item => Option.contains(item.self, true)),
		Option.flatMap(item => item.hostname)
	)
}

// What is used of what there is, so the figure says what its number is.
export function usedLabel(used: number, total: number) {
	return total > 0 ? `${bytesLabel(used)} / ${bytesLabel(total)}` : bytesLabel(used)
}

export function machineDetail(snapshot: Snapshot, history: Option.Option<MachineHistory>) {
	const latest = Option.flatMap(history, found => Array.last(found.samples))
	const disks = Option.match(history, {onNone: Array.empty, onSome: found => found.disks})
	const used = Number.sumAll(Array.map(disks, disk => disk.used))
	const total = Number.sumAll(Array.map(disks, disk => disk.total))

	return {
		disk: total > 0 ? usedLabel(used, total) : '—',
		history,
		memory: shown(latest, sample => usedLabel(sample.memoryUsed, sample.memoryTotal)),
		memoryTotal: Option.match(latest, {onNone: Function.constant(0), onSome: sample => sample.memoryTotal}),
		name: Option.match(machineHost(snapshot), {
			onNone: Function.constant('Machine'),
			onSome: hostname => Array.headNonEmpty(String.split(hostname, '.'))
		})
	}
}

export function loadAverages(history: Option.Option<MachineHistory>) {
	return pipe(
		history,
		Option.map(found => found.load),
		Option.filter(Array.isReadonlyArrayNonEmpty),
		Option.map(values =>
			pipe(
				values,
				Array.map(value => value.toFixed(2)),
				Array.join(' / ')
			)
		)
	)
}

// One slot's readings: the machine's CPU and memory, and each service's memory, in bytes.
export type Moment = {
	readonly apps: Readonly<Record<AppId, number>>
	readonly cpu: Option.Option<number>
	readonly memory: Option.Option<number>
}

export type Board = {
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	readonly moments: readonly Option.Option<Moment>[]
	// One slot's length in milliseconds.
	readonly slot: number
}

function slotNumber(slot: number, time: number) {
	return Math.ceil(time / slot)
}

// The history's slots as the board's 60, each with its newest sample.
export function boardOf(history: MachineHistory, range: TimeFrame) {
	const slot = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS
	const first = slotNumber(slot, DateTime.toEpochMillis(history.time)) - (SLOTS - 1)
	const samples = Array.map(history.samples, (sample: Sample) => ({
		index: Number.clamp(slotNumber(slot, DateTime.toEpochMillis(sample.time)) - first, {
			maximum: SLOTS - 1,
			minimum: 0
		}),
		moment: {
			apps: pipe(
				sample.apps,
				Option.filter(() => Duration.isPositive(sample.appsCoverage)),
				Option.getOrElse(Array.empty<AppSample>),
				Array.map(app => [app.id, app.memory] as const),
				Record.fromEntries
			),
			cpu: Option.filter(sample.cpu, () => Duration.isPositive(sample.cpuCoverage)),
			memory: Option.liftPredicate(
				sample.memoryUsed,
				() => Duration.isPositive(sample.memoryCoverage) && sample.memoryTotal > 0
			)
		} satisfies Moment
	}))
	return {
		first,
		moments: Array.makeBy(SLOTS, index =>
			pipe(
				samples,
				Array.findLast(sample => sample.index === index),
				Option.map(sample => sample.moment)
			)
		),
		slot
	} satisfies Board
}

const boards = new WeakMap<MachineHistory, {readonly board: Board; readonly range: TimeFrame}>()

// The history over the range as a board, kept for as long as the history and the range are the ones drawn.
export function boardOfHistory(history: MachineHistory, range: TimeFrame) {
	const saved = boards.get(history)
	const board = saved?.range === range ? saved.board : boardOf(history, range)
	boards.set(history, {board, range})
	return board
}

// A line beside history that is drawn but may not be whole or current: red with Retry when asking again can help, else amber.
export type HistoryNotice = {readonly line: string; readonly retry: boolean}

// What the machine's history says of itself beside its board: a refresh that failed, readings the server couldn't take, or none taken lately.
export function historyNotice(metrics: MetricsRead) {
	return Option.flatMap(AsyncResult.value(metrics), history => {
		if (AsyncResult.isFailure(metrics)) return Option.some({line: 'Couldn’t refresh history', retry: true})
		if (Option.isSome(history.error)) return Option.some({line: 'Some readings failed', retry: false})
		if (history.stale) return Option.some({line: 'History may be out of date', retry: false})
		return Option.none()
	})
}

// A page drawn from the history: its progress until the board arrives, or why it never did.
export function historyRead(
	history: {readonly historyFailed: boolean; readonly historyLoading: boolean},
	board: Option.Option<Board>
) {
	if (Option.isSome(board)) return READY
	return {
		loading: history.historyLoading,
		problem: history.historyFailed ? Option.some('Couldn’t load history') : Option.none(),
		retry: true
	} satisfies PaneRead
}

// The index of a slot number; a slot that has left the window has none.
export function indexOf(board: Board, slot: number) {
	return Option.liftPredicate(slot - board.first, index => index >= 0 && index < SLOTS)
}

export function cpuLabel(percent: number) {
	if (percent >= 1) return `${Number.round(percent, 0)}%`
	if (percent >= 0.1) return `${percent.toFixed(1)}%`
	return '0%'
}

// The machine's CPU over the range as bars in one colour, on a scale of the whole machine.
export function cpuBarsOf(board: Board, color: string) {
	return Array.flatMap(board.moments, (moment, at) =>
		pipe(
			moment,
			Option.flatMap(found => found.cpu),
			Option.match({
				onNone: Array.empty<ReturnType<typeof bars>[number]>,
				onSome: cpu => bars(at, [{color, value: cpu}], 100)
			})
		)
	)
}

// What the machine, or one service, held in a moment; none when the moment wasn't read.
export function memoryAt(moment: Option.Option<Moment>, id: Option.Option<AppId>) {
	return Option.match(id, {
		onNone: () => Option.flatMap(moment, found => found.memory),
		onSome: app => Option.flatMapNullishOr(moment, found => found.apps[app])
	})
}

// The machine's memory, or one service's, over the range as bars drawn upward in one colour, for a chart that holds just that.
export function memoryBarsOf(board: Board, color: string, id: Option.Option<AppId>) {
	const readings = Array.map(board.moments, moment => memoryAt(moment, id))
	const peak = Array.reduce(readings, 1e-6, (most, reading) =>
		Number.max(most, Option.getOrElse(reading, Function.constant(0)))
	)
	return Array.flatMap(readings, (reading, at) =>
		Option.match(reading, {
			onNone: Array.empty<ReturnType<typeof bars>[number]>,
			onSome: memory => bars(at, [{color, value: memory}], peak * HEADROOM)
		})
	)
}
