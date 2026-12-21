import {
	Array,
	DateTime,
	Duration,
	Function,
	Number,
	Option,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	Tuple,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {SLOTS, momentOf} from '@deslop/components/board'
import {couldNotLoad} from '@deslop/components/format'
import type {Range} from '@deslop/components/range'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {ItemId} from '#inventory/contract.ts'
import type {AppId, InventoryWatch} from '#inventory/contract.ts'
import type {AppSample, AppStorage, MachineHistory, Sample} from '#metrics/contract.ts'
import type {MetricsRead} from '#metrics/screen.ts'

export const MACHINE = ItemId.make('machine')

export type Resource = typeof Resource.Type
export const Resource = Schema.Literals(['CPU', 'RAM', 'Disk used'])
// High utilization turns amber; near capacity turns red.
export const HIGH_LOAD = 0.75
export const NEARLY_FULL = 0.9

export function machineHost(snapshot: Pick<InventoryWatch, 'items'>) {
	return pipe(
		snapshot.items,
		Array.findFirst(item => Option.contains(item.self, true)),
		Option.flatMap(Struct.get('hostname'))
	)
}

export function machineDetail(snapshot: InventoryWatch, history: Option.Option<MachineHistory>) {
	const latest = Option.flatMap(history, found => Array.last(found.samples))
	return {
		diskTotal: pipe(
			history,
			Option.map(found => Number.sumAll(Array.map(found.disks, Struct.get('total')))),
			Option.getOrElse(Function.constant(0))
		),
		memoryTotal: Option.match(latest, {onNone: Function.constant(0), onSome: sample => sample.memoryTotal}),
		name: Option.match(machineHost(snapshot), {
			onNone: Function.constant('Machine'),
			onSome: hostname => Array.headNonEmpty(String.split(hostname, '.'))
		})
	}
}

// One slot's readings: the machine's CPU and memory, and each service's memory, in bytes.
export type Moment = {
	readonly apps: Readonly<Record<AppId, AppSample>>
	readonly cpu: Option.Option<number>
	readonly memory: Option.Option<number>
	// The space used on the machine's disks, in bytes.
	readonly storage: Option.Option<number>
	// The space each workload owns, in bytes, as last read when the moment was; none for a workload not read yet.
	readonly storageApps: Readonly<Record<AppId, number>>
	readonly time: DateTime.Utc
}

export type Board = {
	// The slot number of index 0: slots are calendar boundaries, so a moment keeps its number as the window slides.
	readonly first: number
	readonly moments: readonly Option.Option<Moment>[]
	// Whether its history is still to be read: its sparks then wait in place.
	readonly pending: boolean
	// The span the board covers, which names its moments.
	readonly range: Range
	// One slot's length in milliseconds.
	readonly slot: number
	readonly time: DateTime.Utc
}

// The slot a reading closes, numbered by its start, so a slot's moment is its start and the newest never stands in the future.
export function slotNumber(slot: number, time: number) {
	return Number.decrement(Math.ceil(time / slot))
}

// The board's right edge: the end of its newest slot, or now where that slot is still running.
export function boardEnd(board: Board) {
	return momentOf(
		board.range,
		board.slot,
		Number.min((board.first + SLOTS) * board.slot, DateTime.toEpochMillis(board.time))
	)
}

export type HistoryFields = Schema.Struct.Type<typeof MachineHistory.fields>

// The history's slots as the board's 60, each with its newest sample.
export function boardOf(history: HistoryFields, span: Range) {
	const slot = Duration.toMillis(TIME_FRAME_DURATIONS[span]) / SLOTS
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
				storageApps: pipe(
					sample.appStorage,
					Option.getOrElse(Array.empty<AppStorage>),
					Record.fromIterableWith(entry => Tuple.make(entry.id, entry.used))
				),
				time: sample.time
			} satisfies Moment
		)
	)
	return {
		first,
		moments: Array.makeBy(SLOTS, index => Option.fromUndefinedOr(samples[index])),
		pending: false,
		range: span,
		slot,
		time: history.time
	} satisfies Board
}

const boards = new WeakMap<HistoryFields, Board>()

// The history as a board over its span, kept for as long as the history is the one drawn; each span has its own history.
export function boardOfHistory(history: HistoryFields, span: Range) {
	const saved = boards.get(history)
	if (Predicate.isNotUndefined(saved)) return saved
	const board = boardOf(history, span)
	boards.set(history, board)
	return board
}

// A history whose newest reading is late, in the words the web's notice and the MCP view share.
export const OUT_OF_DATE = 'History may be out of date'

export function historyWarning(history: HistoryFields, now: DateTime.Utc) {
	const problem = Option.getOrUndefined(history.error)
	if (Predicate.isNotUndefined(problem)) return Option.some(problem)
	if (history.stale || Duration.toSeconds(DateTime.distance(history.time, now)) > 90) {
		return Option.some(OUT_OF_DATE)
	}
	return Option.none()
}

// What the machine's history says of itself beside its board: a refresh that failed, readings the server couldn't take, or none taken lately.
export function historyNotice(metrics: MetricsRead, now: DateTime.Utc) {
	if (AsyncResult.isFailure(metrics) && isDeniedCause(metrics.cause)) {
		return Option.some('History access denied')
	}
	if (AsyncResult.isFailure(metrics) && Option.isNone(AsyncResult.value(metrics))) {
		return Option.some(couldNotLoad('history'))
	}
	return Option.flatMap(AsyncResult.value(metrics), history => {
		if (AsyncResult.isFailure(metrics)) return Option.some('Couldn’t refresh history')
		return historyWarning(history, now)
	})
}

// What the machine, or one service, held in a moment; none when the moment wasn't read.
export function memoryAt(moment: Option.Option<Moment>, id: Option.Option<AppId>) {
	return Option.match(id, {
		onNone: () => Option.flatMap(moment, Struct.get('memory')),
		onSome: app => Option.flatMapNullishOr(moment, found => found.apps[app]?.memory)
	})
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

// The space the machine's disks, or one workload, held in a moment; none when the moment wasn't read.
export function storageAt(moment: Option.Option<Moment>, id: Option.Option<AppId>) {
	return Option.match(id, {
		onNone: () => Option.flatMap(moment, Struct.get('storage')),
		onSome: app => Option.flatMapNullishOr(moment, found => found.storageApps[app])
	})
}

// A measured zero keeps the line on the baseline. Only absent readings interrupt it.
// Normalized to a fixed 0–100% scale of real capacity, omitting raw value so Swift Charts draws no auto-fitted axis labels.
export function fixedLinePoints(readings: readonly Option.Option<number>[], capacity: number) {
	if (capacity <= 0) return Array.empty<{readonly x: number; readonly y: number}>()
	return Array.flatMap(readings, (reading, x) =>
		Option.match(reading, {
			onNone: () => [],
			onSome: value => [{x, y: Number.clamp(value / capacity, {maximum: 1, minimum: 0})}]
		})
	)
}

// What the machine's bands say when their history cannot be read, on the web and the iPhone.
export const HISTORY_UNAVAILABLE = 'History unavailable'
