import {Array, Number, Option, Order, Record, Struct, pipe} from 'effect'
import type {Duration} from 'effect'

import {ActivityOverview, Count, OperationCount} from '@deslop/runtime/shared/activity'

import {OperationKey, RetainedService, appName} from './contract.ts'
import type {TraceId} from './contract.ts'
import type {CountedRuns, Settled, SlotUse, Use} from './runs.ts'
import {failureMessage, publicText} from './shared.ts'

// Deploy shows this many operations, those with the most failures first.
const BUSIEST = 30

// What operations usually take, by their ids; nothing for one without enough earlier runs to tell.
export type Usual = Readonly<Record<string, Duration.Duration>>

// One range as every read of it shares it: what each operation did over the whole of it, over its last hour and, for drawing alone, in each of its slots.
export type RangeFrame = {
	readonly counted: readonly CountedRuns[]
	// The number of the first slot drawn, and one slot's length in milliseconds.
	readonly first: number
	readonly hour: readonly Use[]
	readonly settled: Settled
	readonly slot: number
	readonly uses: readonly SlotUse[]
	readonly usual: Usual
}

export function usualOf(usual: Usual, key: OperationKey) {
	return Record.get(usual, OperationKey.id(key))
}

// Where a run broke and why; none for a run that passed.
function failureOf(row: Parameters<typeof failureMessage>[0] & {readonly broken: Option.Option<string>}) {
	return Option.map(row.broken, span => ({error: failureMessage(row), span: publicText(span)}))
}

// What a row says of a run beyond its numbers, by the order it arrived in.
export type RunDetail = Parameters<typeof failureOf>[0] & {readonly arrival: number; readonly id: TraceId}

// What a tool says of the operations it picked: the slowest run of each and its newest failure in full, under every app Scope keeps: those with failures first and then the busiest, a quiet one with none.
export function foundOperations(
	counted: readonly CountedRuns[],
	details: readonly RunDetail[],
	services: readonly RetainedService[]
) {
	const byArrival = Record.fromIterableBy(details, row => `${row.arrival}`)
	function detailOf(run: CountedRuns['slowest']) {
		return Record.get(byArrival, `${run.id}`)
	}
	const rows = pipe(
		counted,
		Array.map(found => {
			const failed = Option.flatMap(found.newestFailure, detailOf)
			const failure = Option.flatMap(failed, failureOf)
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
		Array.groupBy(Struct.get('app'))
	)
	return pipe(
		RetainedService.ours(services),
		Array.groupBy(row => appName(row.service)),
		Record.values,
		Array.map(group => ({...RetainedService.Total.combineAll(group), name: appName(group[0].service)})),
		Array.sortBy(
			Order.mapInput(Order.flip(Order.Number), Struct.get('failures')),
			Order.mapInput(Order.flip(Order.Number), Struct.get('count'))
		),
		Array.map(app => ({name: app.name, operations: Array.map(rows[app.name] ?? [], Struct.get('row'))}))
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
		apps: pipe(
			frame.uses,
			Array.groupBy(use => use.key.app),
			Record.toEntries,
			Array.sortWith(Struct.get(0), Order.String),
			Array.map(entry => ({
				name: entry[1][0].key.app,
				slots: bySlot(entry[1], group => Count.of({...Count.Total.combineAll(group), at: group[0].at}))
			}))
		),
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
