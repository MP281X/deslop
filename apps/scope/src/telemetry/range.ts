import {Array, DateTime, Option, Record, Struct, pipe} from 'effect'
import type {Duration} from 'effect'

import {CountedOperation, OperationKey} from './contract.ts'
import type {TraceId} from './contract.ts'
import type {CountedRuns, SlotUse, Use} from './runs.ts'
import {failureMessage, publicText} from './shared.ts'

// What operations usually take, by their ids; nothing for one without enough earlier runs to tell.
export type Usual = Readonly<Record<string, Duration.Duration>>

// One range as every read of it shares it: what each operation did over the whole of it, over its last hour and, for drawing alone, in each of its slots.
export type RangeFrame = {
	readonly counted: readonly CountedRuns[]
	// The number of the first slot drawn, and one slot's length in milliseconds.
	readonly first: number
	readonly hour: readonly Use[]
	readonly slot: number
	readonly uses: readonly SlotUse[]
	readonly usual: Usual
}

export function usualOf(usual: Usual, key: OperationKey) {
	return Record.get(usual, OperationKey.id(key))
}

// What a tool says of the operations it picked, beside what each usually takes: the slowest run of each and its newest failure in full, from what the rows say by the order the runs arrived in.
export function foundOperations(
	counted: readonly CountedRuns[],
	usual: Usual,
	details: readonly (Parameters<typeof failureMessage>[0] & {
		readonly arrival: number
		readonly broken: Option.Option<string>
		readonly id: TraceId
	})[]
) {
	const byArrival = Record.fromIterableBy(details, row => `${row.arrival}`)
	return pipe(
		counted,
		Array.map(found => {
			const failed = Option.flatMap(found.newestFailure, run => Record.get(byArrival, `${run.id}`))
			const failure = Option.all({
				broken: Option.flatMap(failed, Struct.get('broken')),
				failed,
				run: found.newestFailure
			})
			return pipe(
				byArrival,
				Record.get(`${found.slowest.id}`),
				Option.map(slowest => ({
					failure: Option.map(failure, newest => ({
						at: DateTime.makeUnsafe(newest.run.start),
						error: failureMessage(newest.failed),
						span: publicText(newest.broken),
						trace: newest.failed.id
					})),
					operation: CountedOperation.make({
						...Struct.omit(found.operation, ['usualMs']),
						usualMs: usualOf(usual, found.key)
					}),
					slowest: slowest.id
				}))
			)
		}),
		Array.getSomes
	)
}
