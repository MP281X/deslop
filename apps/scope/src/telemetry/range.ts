import {Array, DateTime, Option, Record, pipe} from 'effect'
import type {Duration} from 'effect'

import {OperationKey} from './contract.ts'
import type {TraceId} from './contract.ts'
import type {CountedRuns, Settled, SlotUse, Use} from './runs.ts'
import {failureMessage, publicText} from './shared.ts'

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

// What a tool says of the operations it picked: the slowest run of each and its newest failure in full.
export function foundOperations(counted: readonly CountedRuns[], details: readonly RunDetail[]) {
	const byArrival = Record.fromIterableBy(details, row => `${row.arrival}`)
	function detailOf(run: CountedRuns['slowest']) {
		return Record.get(byArrival, `${run.id}`)
	}
	return pipe(
		counted,
		Array.map(found => {
			const failed = Option.flatMap(found.newestFailure, detailOf)
			const failure = Option.flatMap(failed, failureOf)
			return Option.map(detailOf(found.slowest), slowest => ({
				failure: Option.map(Option.all({at: found.newestFailure, failed, failure}), newest => ({
					...newest.failure,
					at: DateTime.makeUnsafe(newest.at.start),
					trace: newest.failed.id
				})),
				operation: found.operation,
				slowest: slowest.id
			}))
		}),
		Array.getSomes
	)
}
