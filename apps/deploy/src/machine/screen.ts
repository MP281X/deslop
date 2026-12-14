import {
	Array,
	DateTime,
	Duration,
	Function,
	Number,
	Option,
	Predicate,
	Record,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'
import type {Schema} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {HEADROOM, SLOTS, bars} from '@deslop/components/board'
import {inZone, percentOf} from '@deslop/components/format'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'
import type {TimeFrame} from '@deslop/runtime/shared/time'

import {ItemId} from '#inventory/contract.ts'
import type {AppId, InventoryWatch, InventoryItem} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import {itemOwner} from '#inventory/shared.ts'
import type {AppSample, MachineHistory, Sample} from '#metrics/contract.ts'
import {bytesLabel} from '#metrics/screen.ts'
import type {MetricsRead} from '#metrics/screen.ts'

export const MACHINE = ItemId.make('machine')

// Past this share of what there is, a meter turns amber.
export const NEARLY_FULL = 0.9

export function machineHost(snapshot: Pick<InventoryWatch, 'items'>) {
	return pipe(
		snapshot.items,
		Array.findFirst(item => Option.contains(item.self, true)),
		Option.flatMap(Struct.get('hostname'))
	)
}

// What is used of what there is, so the figure says what its number is; a unit both share is said once.
export function usedLabel(used: number, total: number) {
	if (total <= 0) return bytesLabel(used)
	const part = bytesLabel(used)
	const whole = bytesLabel(total)
	return String.endsWith(part, String.slice(whole, -3))
		? `${String.slice(part, 0, -3)} / ${whole}`
		: `${part} / ${whole}`
}

export function machineDetail(snapshot: InventoryWatch, history: Option.Option<MachineHistory>) {
	const latest = Option.flatMap(history, found => Array.last(found.samples))
	const disks = Option.match(history, {onNone: Array.empty, onSome: found => found.disks})
	const used = Number.sumAll(Array.map(disks, Struct.get('used')))
	const total = Number.sumAll(Array.map(disks, Struct.get('total')))

	return {
		cpu: shown(Option.flatMap(history, Struct.get('latestCpu')), percentOf),
		disk: total > 0 ? usedLabel(used, total) : '—',
		diskTotal: total,
		diskUsed: Option.liftPredicate(used, () => total > 0),
		history,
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
		Option.map(Struct.get('load')),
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
	readonly apps: Readonly<Record<AppId, AppSample>>
	readonly cpu: Option.Option<number>
	readonly memory: Option.Option<number>
	// The space used on the machine's disks, in bytes.
	readonly storage: Option.Option<number>
	readonly time: DateTime.Utc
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

export type HistoryFields = Schema.Struct.Type<typeof MachineHistory.fields>

// The history's slots as the board's 60, each with its newest sample.
export function boardOf(history: HistoryFields, range: TimeFrame) {
	const slot = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS
	const first = slotNumber(slot, DateTime.toEpochMillis(history.time)) - Number.decrement(SLOTS)
	const samples = Record.fromIterableWith(history.samples, (sample: Sample) =>
		Tuple.make(
			String.String(
				Number.clamp(slotNumber(slot, DateTime.toEpochMillis(sample.time)) - first, {
					maximum: Number.decrement(SLOTS),
					minimum: 0
				})
			),
			{
				apps: pipe(
					sample.apps,
					Option.filter(() => Duration.isPositive(sample.appsCoverage)),
					Option.getOrElse(Array.empty<AppSample>),
					Record.fromIterableBy(Struct.get('id'))
				),
				cpu: Option.filter(sample.cpu, () => Duration.isPositive(sample.cpuCoverage)),
				memory: Option.liftPredicate(
					sample.memoryUsed,
					() => Duration.isPositive(sample.memoryCoverage) && sample.memoryTotal > 0
				),
				storage: Option.filter(sample.storageUsed, () => Duration.isPositive(sample.storageCoverage)),
				time: sample.time
			} satisfies Moment
		)
	)
	return {first, moments: Array.makeBy(SLOTS, index => Option.fromUndefinedOr(samples[index])), slot} satisfies Board
}

const boards = new WeakMap<HistoryFields, {readonly board: Board; readonly range: TimeFrame}>()

// The history over the range as a board, kept for as long as the history and the range are the ones drawn.
export function boardOfHistory(history: HistoryFields, range: TimeFrame) {
	const saved = boards.get(history)
	const board = saved?.range === range ? saved.board : boardOf(history, range)
	boards.set(history, {board, range})
	return board
}

// A line beside history that is drawn but may not be whole or current: red with Retry when asking again can help, else amber.
export type HistoryNotice = {readonly line: string; readonly retry: boolean}

export function historyWarning(history: HistoryFields, now: DateTime.Utc) {
	const problem = Option.getOrUndefined(history.error)
	if (Predicate.isNotUndefined(problem)) return Option.some({line: problem, retry: false})
	if (history.stale || Duration.toSeconds(DateTime.distance(history.time, now)) > 90) {
		return Option.some({line: 'History may be out of date', retry: false})
	}
	return Option.none()
}

// What the machine's history says of itself beside its board: a refresh that failed, readings the server couldn't take, or none taken lately.
export function historyNotice(metrics: MetricsRead, now: DateTime.Utc) {
	if (AsyncResult.isFailure(metrics) && isDeniedCause(metrics.cause)) {
		return Option.some({line: 'History access denied', retry: false})
	}
	if (AsyncResult.isFailure(metrics) && Option.isNone(AsyncResult.value(metrics))) {
		return Option.some({line: 'Couldn’t load history', retry: true})
	}
	return Option.flatMap(AsyncResult.value(metrics), history => {
		if (AsyncResult.isFailure(metrics)) return Option.some({line: 'Couldn’t refresh history', retry: true})
		return historyWarning(history, now)
	})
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
			Option.flatMap(Struct.get('cpu')),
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
		onNone: () => Option.flatMap(moment, Struct.get('memory')),
		onSome: app => Option.flatMapNullishOr(moment, found => found.apps[app]?.memory)
	})
}

export function readingTime(moment: Option.Option<Moment>) {
	return shown(moment, value => inZone(value.time, 'second'))
}

// A service's CPU and memory in a moment, each for its own column; a dash for what the moment didn't read.
export function usageOf(moment: Option.Option<Moment>, item: InventoryItem) {
	const app = Option.getOrUndefined(moment)?.apps[itemOwner(item)]
	if (Predicate.isUndefined(app)) return {cpu: '—', memory: '—'}
	const cpu = Option.filter(app.cpu, () => !Option.exists(app.cpuCoverage, Duration.isZero))
	return {cpu: shown(cpu, percentOf), memory: bytesLabel(app.memory)}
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

// RAM in the moment and the disks now, each as used of the whole and the share a meter fills.
export type Meter = {
	readonly fraction: number
	readonly label: string
	readonly value: string
	readonly warning: boolean
}

function meterOf(label: string, used: Option.Option<number>, total: number) {
	return pipe(
		used,
		Option.filter(() => total > 0),
		Option.match({
			onNone: () => ({fraction: 0, label, value: '—', warning: false}) satisfies Meter,
			onSome: found => {
				const fraction = Number.clamp(found / total, {maximum: 1, minimum: 0})
				return {fraction, label, value: usedLabel(found, total), warning: fraction >= NEARLY_FULL} satisfies Meter
			}
		})
	)
}

export function metersOf(machine: ReturnType<typeof machineDetail>, moment: Option.Option<Moment>) {
	return Tuple.make(
		meterOf('RAM', memoryAt(moment, Option.none()), machine.memoryTotal),
		meterOf('Disk', machine.diskUsed, machine.diskTotal)
	)
}

// The mean of the slots that were read; none when no slot was.
export function meanOf(readings: readonly Option.Option<number>[]) {
	return pipe(
		Array.getSomes(readings),
		Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
		Option.map(found => Number.sumAll(found) / found.length)
	)
}

// The share of the machine's CPU a service, or the whole machine, used in a moment; none for a moment that didn't read it.
export function cpuAt(moment: Option.Option<Moment>, id: Option.Option<AppId>) {
	return Option.match(id, {
		onNone: () => Option.flatMap(moment, Struct.get('cpu')),
		onSome: app =>
			pipe(
				moment,
				Option.flatMapNullishOr(found => found.apps[app]),
				Option.flatMap(sample => Option.filter(sample.cpu, () => !Option.exists(sample.cpuCoverage, Duration.isZero)))
			)
	})
}

// What a service, or the whole machine, used on average over the range: its CPU share and its memory in bytes.
export function meanUsage(board: Board, id: Option.Option<AppId>) {
	return {
		cpu: meanOf(Array.map(board.moments, moment => cpuAt(moment, id))),
		memory: meanOf(Array.map(board.moments, moment => memoryAt(moment, id)))
	}
}
