import {Array, Duration, Number, Option, Record, Schema, Struct, pipe} from 'effect'

import {AppName, CountedOperation, OperationKey, Runtime} from './contract.ts'

const Column = Schema.fromJsonString(Schema.Array(Schema.Finite))

// One operation's runs in one stretch of a range as columns, the oldest first: a month holds millions, which a record each would not fit in memory.
export type RunColumns = typeof RunColumns.Type
export const RunColumns = Schema.Struct({
	app: AppName,
	duration: Column,
	failed: Column,
	id: Column,
	name: Schema.String,
	runtime: Runtime,
	start: Column
})

type Run = {readonly duration: number; readonly id: number; readonly start: number}

// Durations from the shortest up. A day holds many thousands, which numbers sorted by a function take ten times as long for.
export function sortedOf(durations: ArrayLike<number>) {
	// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Float64Array's own sort, in place and numeric.
	return new Float64Array(durations).sort()
}

// The nearest rank in sorted durations: the least that `percent` of a hundred runs stayed within.
export function rankOf(sorted: Float64Array, percent: number) {
	return sorted[Number.max(0, Number.decrement(Math.ceil((sorted.length * percent) / 100)))] ?? 0
}

// Whether a run started after another, or beside it and took longer or as long.
function isNewer(run: Run, than: Run) {
	return run.start > than.start || (run.start === than.start && run.duration >= than.duration)
}

// What every operation of a range did in its settled runs.
export function talliesOf(runs: readonly RunColumns[]) {
	return pipe(
		Array.groupBy(runs, OperationKey.id),
		Record.values,
		Array.map(columns => {
			const durations = new Float64Array(Number.sumAll(Array.map(columns, found => found.start.length)))
			const seen = {count: 0, failures: 0, newestFailure: Option.none<Run>(), slowest: Option.none<Run>(), totalMs: 0}
			for (const slot of columns) {
				Array.forEach(slot.start, (start, index) => {
					const run = {duration: slot.duration[index] ?? 0, id: slot.id[index] ?? 0, start}
					durations[seen.count] = run.duration
					seen.count += 1
					seen.totalMs += run.duration
					if (!Option.exists(seen.slowest, found => found.duration >= run.duration)) seen.slowest = Option.some(run)
					if (slot.failed[index] !== 1) return
					seen.failures += 1
					if (!Option.exists(seen.newestFailure, found => isNewer(found, run))) seen.newestFailure = Option.some(run)
				})
			}
			return Option.map(seen.slowest, slowest => ({
				key: OperationKey.make(Struct.pick(columns[0], ['app', 'name', 'runtime'])),
				tally: {...seen, durations: sortedOf(durations), slowest}
			}))
		}),
		Array.getSomes
	)
}

// An operation over the whole range, with its newest failed run and its slowest.
export function countedRuns(key: OperationKey, tally: ReturnType<typeof talliesOf>[number]['tally']) {
	return {
		key,
		newestFailure: tally.newestFailure,
		operation: CountedOperation.make({
			...Struct.pick(key, ['app', 'name', 'runtime']),
			count: tally.count,
			failures: tally.failures,
			p50Ms: Duration.millis(rankOf(tally.durations, 50)),
			p95Ms: Duration.millis(rankOf(tally.durations, 95)),
			totalMs: Duration.millis(tally.totalMs),
			usualMs: Option.none()
		}),
		slowest: tally.slowest
	}
}

export type CountedRuns = ReturnType<typeof countedRuns>
