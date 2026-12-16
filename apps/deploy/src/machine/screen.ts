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
import {Component, Mount, UiSchema} from 'effect/ui'

import {HEADROOM, SLOTS, isScrub, momentLabel} from '@deslop/components/board'
import {inZone, percentOf} from '@deslop/components/format'
import type {MirrorTap} from '@deslop/components/web/mirror'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {TIME_FRAME_DURATIONS} from '@deslop/runtime/shared/time'

import {HOUR, TEN_DAYS} from '#reads'

import {LIVE, ProcessPick} from '#app-detail/screen.ts'
import {ItemId} from '#inventory/contract.ts'
import type {AppId, InventoryWatch} from '#inventory/contract.ts'
import {shown} from '#inventory/screen.ts'
import type {AppSample, MachineHistory, Sample} from '#metrics/contract.ts'
import {bytesLabel} from '#metrics/screen.ts'
import type {MetricsRead} from '#metrics/screen.ts'

export const MACHINE = ItemId.make('machine')

export type Resource = typeof Resource.Type
export const Resource = Schema.Literals(['CPU', 'RAM', 'Disk used'])
export const RESOURCE_SYMBOLS = {CPU: 'cpu', 'Disk used': 'internaldrive', RAM: 'memorychip'} as const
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
	readonly time: DateTime.Utc
}

function slotNumber(slot: number, time: number) {
	return Math.ceil(time / slot)
}

export type HistoryFields = Schema.Struct.Type<typeof MachineHistory.fields>

// The spans a board covers: the hour every screen reads, and the ten days a detail sets it against.
export type Span = typeof Span.Type
export const Span = Schema.Literals(['days', 'hour'])
const SPANS = {days: TEN_DAYS, hour: TIME_FRAME_DURATIONS[HOUR]} satisfies Record<Span, Duration.Duration>

// The history's slots as the board's 60, each with its newest sample.
export function boardOf(history: HistoryFields, span: Span) {
	const slot = Duration.toMillis(SPANS[span]) / SLOTS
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
	return {
		first,
		moments: Array.makeBy(SLOTS, index => Option.fromUndefinedOr(samples[index])),
		slot,
		time: history.time
	} satisfies Board
}

// The first slot also holds any visible part of the preceding slot, as on the server.
export function slotSpan(board: Board, index: number) {
	const end = (board.first + index) * board.slot
	return {
		end: DateTime.makeUnsafe(end),
		start: DateTime.makeUnsafe(index === 0 ? DateTime.toEpochMillis(board.time) - board.slot * SLOTS : end - board.slot)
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

const readouts = new WeakMap<Board, readonly string[]>()

export function dayReadouts(board: Board) {
	const saved = readouts.get(board)
	if (Predicate.isNotUndefined(saved)) return saved
	const labels = Array.makeBy(board.moments.length, index => dayReadout(board, index))
	readouts.set(board, labels)
	return labels
}

// The moment a tap chose, else the latest read: every number follows it.
export function momentAt(board: Board, at: Option.Option<number>) {
	const index = Option.getOrElse(at, () =>
		pipe(
			board.moments,
			Array.findLastIndex(Option.isSome),
			Option.getOrElse(Function.constant(Number.decrement(SLOTS)))
		)
	)
	return {index, moment: Option.flatten(Option.fromUndefinedOr(board.moments[index]))}
}

export type ChartMessage = typeof ChartMessage.Type
export const ChartMessage = UiSchema.TaggedEnum({
	Choose: {slot: Schema.Int, span: Span, toggle: Schema.Boolean},
	Live: {}
})

// Both pairs of plots share a single absolute selection. Selecting the other
// range moves the rule. Keep the time when a finger lifts to scroll down to the processes.
export const ChartState = Component.define({
	message: ChartMessage,
	model: Schema.Option(Schema.Struct({slot: Schema.Int, span: Span})),
	name: 'DeployCharts',
	props: Schema.Struct({days: Schema.Int, hour: Schema.Int}),
	restore: false
}).make({
	init: Option.none,
	parts: (p, selected) => {
		function range(span: Span) {
			const first = p.props[span]
			return {
				at: pipe(
					selected,
					Option.filter(choice => choice.span === span),
					Option.map(choice => choice.slot - first),
					Option.filter(index => index >= 0 && index < SLOTS)
				),
				pick: p.part(el =>
					el.on('scrub', payload => {
						if (!isScrub(payload) || payload.scrub < 0) return undefined
						return ChartMessage.Choose({slot: first + payload.scrub, span, toggle: false})
					})
				),
				watch: p.part((el, mount: Mount.Issued<MirrorTap, never, unknown, MirrorTap>) =>
					el.onMount(Mount.map(mount, tap => ChartMessage.Choose({slot: first + tap.index, span, toggle: !tap.keyed})))
				)
			}
		}
		return {
			days: range('days'),
			hour: range('hour'),
			live: p.part((el, event: string) => el.on(event, ChartMessage.Live()))
		}
	},
	update: {
		Choose: ($, message) => {
			if (
				message.toggle &&
				Option.exists($.model, current => current.span === message.span && current.slot === message.slot)
			) {
				return $.set(Option.none())
			}
			return $.set(Option.some({slot: message.slot, span: message.span}))
		},
		Live: $ => $.set(Option.none())
	}
})

export type ChartParts = Component.Headless.Parts<typeof ChartState>

export function chartPick(
	boards: {readonly board: Option.Option<Board>; readonly context: {readonly board: Option.Option<Board>}},
	state: ChartParts
) {
	return pipe(
		Option.all([boards.context.board, state.days.at]),
		Option.map(found =>
			ProcessPick.cases.Day.make({label: dayReadout(found[0], found[1]), slot: found[0].first + found[1]})
		),
		Option.orElse(() =>
			Option.map(Option.all([boards.board, state.hour.at]), found =>
				ProcessPick.cases.Slot.make({...slotSpan(found[0], found[1]), label: momentLabel(found[0], HOUR, found[1])})
			)
		),
		Option.getOrElse(() => LIVE)
	)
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

// A ten-day board's time labels: the date of a slot, and "now" for the last.
export function dayLabel(board: Board, index: number) {
	if (index === Number.decrement(board.moments.length)) return 'now'
	return inZone(slotSpan(board, index).start, 'day')
}

export function historyWarning(history: HistoryFields, now: DateTime.Utc) {
	const problem = Option.getOrUndefined(history.error)
	if (Predicate.isNotUndefined(problem)) return Option.some(problem)
	if (history.stale || Duration.toSeconds(DateTime.distance(history.time, now)) > 90) {
		return Option.some('History may be out of date')
	}
	return Option.none()
}

// What the machine's history says of itself beside its board: a refresh that failed, readings the server couldn't take, or none taken lately.
export function historyNotice(metrics: MetricsRead, now: DateTime.Utc) {
	if (AsyncResult.isFailure(metrics) && isDeniedCause(metrics.cause)) {
		return Option.some('History access denied')
	}
	if (AsyncResult.isFailure(metrics) && Option.isNone(AsyncResult.value(metrics))) {
		return Option.some('Couldn’t load history')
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

export function readingTime(moment: Option.Option<Moment>) {
	return shown(moment, value => inZone(value.time, 'second'))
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

// A measured zero keeps the line on the baseline. Only absent readings interrupt it.
export function linePoints(board: Board, color: string, id: Option.Option<AppId>, read: typeof memoryAt) {
	const readings = Array.map(board.moments, moment => read(moment, id))
	const peak = Array.reduce(Array.getSomes(readings), 1e-6, Number.max)
	const scale = read === cpuAt && Option.isNone(id) ? 100 : peak * HEADROOM
	return Array.flatMap(readings, (reading, x) =>
		Option.match(reading, {onNone: () => [], onSome: value => [{color, value, x, y: value / scale}]})
	)
}
