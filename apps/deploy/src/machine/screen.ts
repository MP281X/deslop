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
import {inZone, noneWithin, rangeLabel, couldNotLoad} from '@deslop/components/format'
import {Range} from '@deslop/components/range'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {TEN_DAYS} from '#reads'

import {ItemId} from '#inventory/contract.ts'
import type {AppId, InventoryWatch} from '#inventory/contract.ts'
import type {AppSample, AppStorage, MachineHistory, Sample} from '#metrics/contract.ts'
import {bytesLabel} from '#metrics/screen.ts'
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
		disk: total > 0 ? usedLabel(used, total) : '—',
		diskTotal: total,
		diskUsed: Option.liftPredicate(used, () => total > 0),
		history,
		// The machine's CPU as last measured, apart from the span's slots, which a long span averages.
		latestCpu: Option.flatMap(history, Struct.get('latestCpu')),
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
	// The span the board covers, which names its moments: a range of the menu, or the ten days a detail sets it against.
	readonly range: Span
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

// The spans a board covers: the range the screen reads, and the ten days a detail sets it against.
export type Span = typeof Span.Type
export const Span = Schema.Union([Range, Schema.Literal('10d')])

// The history's slots as the board's 60, each with its newest sample.
export function boardOf(history: HistoryFields, span: Span) {
	const slot = Duration.toMillis(span === '10d' ? TEN_DAYS : TIME_FRAME_DURATIONS[span]) / SLOTS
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

// The first slot also holds any visible part of the preceding slot, as on the server.
export function slotSpan(board: Board, index: number) {
	const start = (board.first + index) * board.slot
	return {
		end: DateTime.makeUnsafe(start + board.slot),
		start: DateTime.makeUnsafe(index === 0 ? DateTime.toEpochMillis(board.time) - board.slot * SLOTS : start)
	}
}

// A four-hour slot needs both the date and the clock. The edge slots cover
// the partial spans at the start and end of the rolling ten days.
export function dayReadout(board: Board, index: number) {
	const span = slotSpan(board, index)
	const end = DateTime.min(board.time, span.end)
	const day = inZone(span.start, 'day')
	const until = inZone(end, 'day')
	return `${day} ${inZone(span.start, 'minute')}–${until === day ? '' : `${until} `}${inZone(end, 'minute')}`
}

const boards = new WeakMap<HistoryFields, Board>()

// The history as a board over its span, kept for as long as the history is the one drawn; each span has its own history.
export function boardOfHistory(history: HistoryFields, span: Span) {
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
export function fixedLinePoints(readings: readonly Option.Option<number>[], color: string, capacity: number) {
	if (capacity <= 0) return Array.empty<{readonly color: string; readonly x: number; readonly y: number}>()
	return Array.flatMap(readings, (reading, x) =>
		Option.match(reading, {
			onNone: () => [],
			onSome: value => [{color, x, y: Number.clamp(value / capacity, {maximum: 1, minimum: 0})}]
		})
	)
}

export function linePoints(
	board: Board,
	color: string,
	id: Option.Option<AppId>,
	read: typeof memoryAt,
	capacity: number
) {
	return fixedLinePoints(
		Array.map(board.moments, moment => read(moment, id)),
		color,
		capacity
	)
}

// What the machine's bands say when their history cannot be read, on the web and the iPhone.
export const HISTORY_UNAVAILABLE = 'History unavailable'

// What the machine's bands say over a range with no readings, on the web and the iPhone.
export function noReadings(range: Span) {
	return noneWithin('readings', rangeLabel(range))
}
