import {Array, DateTime, Duration, Function, Number, Option, Order, Record, Struct, pipe} from 'effect'

import {ActivityOverview, Count, OperationCount} from '@deslop/runtime/shared/activity'
import type {AppName} from '@deslop/runtime/shared/activity'

import {
	Operation,
	OperationKey,
	Overview,
	RetainedService,
	RouteRuns,
	RouteSlot,
	RouteTrend,
	TellingRun,
	appName
} from './contract.ts'
import type {RunBehind, TraceId} from './contract.ts'
import type {CountedRuns, RunColumns, Settled, SlotUse} from './runs.ts'
import {OPERATION_STATE_RANK, diagnosis, failureMessage, publicText} from './shared.ts'

import {HeatSlot, History, SLOTS} from '#activity/contract.ts'

// The home shows this many operations, those with the most failures first.
const BUSIEST = 30

// What operations usually take, by their ids; none for one without enough earlier runs to tell.
export type Usual = Readonly<Record<string, Option.Option<Duration.Duration>>>

// One range as every read of it shares it: what each operation did over the whole of it and in each of its slots.
export type RangeFrame = {
	readonly counted: readonly CountedRuns[]
	// The number of the slot the range is drawn from, and one slot's length in milliseconds.
	readonly first: number
	readonly settled: Settled
	readonly slot: number
	readonly slots: readonly (readonly RunColumns[])[]
	readonly uses: readonly SlotUse[]
	readonly usual: Usual
}

export function usualOf(usual: Usual, key: OperationKey) {
	return Option.flatten(Record.get(usual, OperationKey.id(key)))
}

// Where a run broke and why; none for a run that passed.
function failureOf(row: Parameters<typeof diagnosis>[0] & {readonly broken: Option.Option<string>}, read = diagnosis) {
	return Option.map(row.broken, span => ({error: read(row), span: publicText(span)}))
}

// What a row says of a run beyond its numbers, by the order it arrived in.
export type RunDetail = Parameters<typeof failureOf>[0] & {readonly arrival: number; readonly id: TraceId}

// What needs a look first, then what ran last.
const attentionFirst = pipe(
	Order.Number,
	Order.mapInput((counted: CountedRuns) => OPERATION_STATE_RANK[counted.operation.state]),
	Order.combine(Order.mapInput(Order.flip(Order.Number), (counted: CountedRuns) => counted.latest))
)

// The run that explains the most: the newest failed one, else the slowest.
export function tellingOf(counted: CountedRuns) {
	return Option.getOrElse(counted.newestFailure, Function.constant(counted.slowest))
}

// Every app Scope keeps with the rows given for it, those with failures first and then the busiest: a quiet app keeps its place with none.
function appsOf<A>(services: readonly RetainedService[], rows: readonly {readonly app: AppName; readonly row: A}[]) {
	const given = Array.groupBy(rows, Struct.get('app'))
	return pipe(
		RetainedService.ours(services),
		Array.groupBy(row => appName(row.service)),
		Record.values,
		Array.map(group => ({...RetainedService.Total.combineAll(group), name: appName(group[0].service)})),
		Array.sortBy(
			Order.mapInput(Order.flip(Order.Number), Struct.get('failures')),
			Order.mapInput(Order.flip(Order.Number), Struct.get('count'))
		),
		Array.map(app => ({name: app.name, operations: Array.map(given[app.name] ?? [], Struct.get('row'))}))
	)
}

export function overviewOf(
	counted: readonly CountedRuns[],
	details: readonly RunDetail[],
	services: readonly RetainedService[]
) {
	const byArrival = Record.fromIterableBy(details, row => `${row.arrival}`)
	return pipe(
		counted,
		Array.sort(attentionFirst),
		Array.map(found =>
			// A run retention dropped since it was counted has no row to open.
			pipe(
				byArrival,
				Record.get(`${tellingOf(found).id}`),
				Option.map(row => ({
					app: found.operation.app,
					row: Operation.make({
						...Struct.omit(found.operation, ['app']),
						telling: TellingRun.make({
							failure: failureOf(row),
							id: row.id,
							start: DateTime.makeUnsafe(tellingOf(found).start)
						})
					})
				}))
			)
		),
		Array.getSomes,
		rows => Overview.make({apps: appsOf(services, rows)})
	)
}

// What a tool says of the operations it picked: the slowest run of each and its newest failure in full.
export function foundOperations(
	counted: readonly CountedRuns[],
	details: readonly RunDetail[],
	services: readonly RetainedService[]
) {
	const byArrival = Record.fromIterableBy(details, row => `${row.arrival}`)
	function detailOf(run: CountedRuns['slowest']) {
		return Record.get(byArrival, `${run.id}`)
	}
	return pipe(
		counted,
		Array.map(found => {
			const failed = Option.flatMap(found.newestFailure, detailOf)
			const failure = Option.flatMap(failed, row => failureOf(row, failureMessage))
			return Option.map(detailOf(found.slowest), slowest => ({
				app: found.operation.app,
				row: {
					failure: Option.zipWith(failure, failed, (told, row) => ({...told, trace: row.id})),
					operation: found.operation,
					slowest: slowest.id
				}
			}))
		}),
		Array.getSomes,
		rows => appsOf(services, rows)
	)
}

// Uses under the slot they fell in, in slot order.
function bySlot<A>(uses: readonly SlotUse[], draw: (group: Array.NonEmptyReadonlyArray<SlotUse>) => A) {
	return pipe(
		uses,
		Array.groupBy(use => `${use.at}`),
		Record.values,
		Array.sortWith(group => group[0].at, Order.Number),
		Array.map(draw)
	)
}

function byApp<A>(uses: readonly SlotUse[], draw: (group: Array.NonEmptyReadonlyArray<SlotUse>) => A) {
	return pipe(
		uses,
		Array.groupBy(use => use.key.app),
		Record.toEntries,
		Array.sortWith(Struct.get(0), Order.String),
		Array.map(entry => ({name: entry[1][0].key.app, slots: bySlot(entry[1], draw)}))
	)
}

// The runs and failures of the range in its slots, for every app and for the busiest operations: those with the most failures first, ties by runs.
export function activityOf(frame: RangeFrame) {
	const operations = pipe(
		frame.uses,
		Array.sortBy(
			Order.mapInput(Order.String, use => use.key.app),
			Order.mapInput(Order.String, use => use.key.runtime),
			Order.mapInput(Order.String, use => use.key.name)
		),
		Array.groupBy(use => OperationKey.id(use.key)),
		Record.values,
		Array.sortBy(
			Order.mapInput(Order.flip(Order.Number), uses => Number.sumAll(Array.map(uses, Struct.get('failures')))),
			Order.mapInput(Order.flip(Order.Number), uses => Number.sumAll(Array.map(uses, Struct.get('runs'))))
		),
		Array.take(BUSIEST)
	)
	return ActivityOverview.make({
		apps: byApp(frame.uses, group => Count.of({...Count.Total.combineAll(group), at: group[0].at})),
		first: frame.first,
		operations: Array.map(operations, uses => ({
			...Struct.pick(uses[0].key, ['app', 'name', 'runtime']),
			slots: bySlot(uses, group =>
				OperationCount.make({...Struct.pick(group[0], ['at', 'failures', 'runs']), p95Ms: group[0].durationMs})
			)
		})),
		slot: frame.slot
	})
}

// How long the slowest run of these took, which is the run their bar opens when none failed.
function slowestIn(uses: Array.NonEmptyReadonlyArray<SlotUse>) {
	return Duration.millis(
		pipe(
			uses,
			Array.map(use => use.slowest.duration),
			Array.max(Order.Number)
		)
	)
}

// Every app that ran in the range, each slot as tall as its slowest run.
export function historyOf(frame: RangeFrame) {
	return History.make({
		apps: byApp(frame.uses, group =>
			HeatSlot.make({...Count.Total.combineAll(group), at: group[0].at, durationMs: slowestIn(group)})
		),
		first: frame.first,
		slot: frame.slot
	})
}

// The small chart of every route of an app, in the order they first ran.
export function trendsOf(frame: {readonly first: number; readonly uses: readonly SlotUse[]}, app: AppName) {
	return pipe(
		frame.uses,
		Array.filter(use => use.key.app === app),
		Array.groupBy(use => OperationKey.id(use.key)),
		Record.values,
		Array.map(uses => {
			const slowest = Number.max(1, Duration.toMillis(slowestIn(uses)))
			const byAt = Record.fromIterableBy(uses, use => `${use.at - frame.first}`)
			return RouteTrend.make({
				...Struct.pick(uses[0].key, ['name', 'runtime']),
				failed: pipe(
					uses,
					Array.filter(use => use.failures > 0),
					Array.map(use => use.at - frame.first)
				),
				// A slot that ran at all stands at one hundredth or more, apart from one that did not.
				slots: Array.makeBy(SLOTS, at =>
					pipe(
						byAt,
						Record.get(`${at}`),
						Option.match({
							onNone: Function.constant(0),
							onSome: use => Number.max(1, Number.round((use.slowest.duration * 100) / slowest, 0))
						})
					)
				)
			})
		})
	)
}

// The run a chart's bar opens, by the order it arrived in: of the bar's app and route when it names them, its newest failure, else its slowest.
export function runBehind(frame: Pick<RangeFrame, 'uses'>, bar: RunBehind) {
	const uses = Array.filter(
		frame.uses,
		use =>
			use.at === bar.at &&
			!Option.exists(bar.app, app => app !== use.key.app) &&
			!Option.exists(bar.operation, key => OperationKey.id(key) !== OperationKey.id(use.key))
	)
	const failures = Array.getSomes(Array.map(uses, Struct.get('newestFailure')))
	if (Array.isReadonlyArrayNonEmpty(failures)) {
		return Option.some(Array.max(failures, Order.mapInput(Order.Number, Struct.get('start'))).id)
	}
	return pipe(
		uses,
		Option.liftPredicate(Array.isReadonlyArrayNonEmpty<SlotUse>),
		Option.map(
			ran =>
				Array.max(
					ran,
					Order.mapInput(Order.Number, use => use.slowest.duration)
				).slowest.id
		)
	)
}

// The slots of one route, which its chart draws.
export function routeOf(frame: RangeFrame, key: OperationKey) {
	const id = OperationKey.id(key)
	return RouteRuns.make({
		first: frame.first,
		slot: frame.slot,
		slots: pipe(
			frame.uses,
			Array.filter(use => OperationKey.id(use.key) === id),
			Array.map(use =>
				RouteSlot.make({at: use.at, durationMs: Duration.millis(use.slowest.duration), failed: use.failures > 0})
			)
		)
	})
}
