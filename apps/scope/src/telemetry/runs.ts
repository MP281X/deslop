import {Array, Duration, MutableHashMap, Number, Option, Schema, Struct, pipe} from 'effect'

import {AppName, Runtime} from '@deslop/runtime/shared/activity'

import {CountedOperation, OperationKey} from './contract.ts'

const Column = Schema.fromJsonString(Schema.Array(Schema.Finite))

// One operation's runs in one slot as columns, the oldest first: a month holds millions, which a record each would not fit in memory.
export type RunColumns = typeof RunColumns.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A SQL row the run arithmetic reads in place.
export const RunColumns = Schema.Struct({
	app: AppName,
	duration: Column,
	failed: Column,
	id: Column,
	name: Schema.String,
	rooted: Column,
	runtime: Runtime,
	start: Column
})

// Which runs a read counts: those started since `cutoff` whose root has arrived, or whose export has had its minute to.
export type Settled = {readonly cutoff: number; readonly settledBefore: number}

type Run = {readonly duration: number; readonly id: number; readonly start: number}

// The nearest rank in sorted durations: the least that `percent` of a hundred runs stayed within.
function rankOf(sorted: Float64Array, percent: number) {
	return sorted[Number.max(0, Number.decrement(Math.ceil((sorted.length * percent) / 100)))] ?? 0
}

// Whether a run started after another, or beside it and took longer or as long.
function isNewer(run: Run, than: Run) {
	return run.start > than.start || (run.start === than.start && run.duration >= than.duration)
}

// What every operation of a range did in its settled runs.
export function talliesOf(slots: readonly (readonly RunColumns[])[], settled: Settled) {
	const byOperation = MutableHashMap.empty<string, Array.NonEmptyReadonlyArray<RunColumns>>()
	for (const slot of slots) {
		for (const columns of slot) {
			MutableHashMap.modifyAt(byOperation, OperationKey.id(columns), held =>
				Option.some(Option.match(held, {onNone: () => Array.of(columns), onSome: Array.append(columns)}))
			)
		}
	}
	return pipe(
		MutableHashMap.values(byOperation),
		Array.fromIterable,
		Array.map(columns => {
			const durations = new Float64Array(Number.sumAll(Array.map(columns, found => found.start.length)))
			const seen = {count: 0, failures: 0, newestFailure: Option.none<Run>(), slowest: Option.none<Run>(), totalMs: 0}
			for (const slot of columns) {
				Array.forEach(slot.start, (start, index) => {
					if (start < settled.cutoff || (slot.rooted[index] === 0 && start >= settled.settledBefore)) return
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
				tally: {
					...seen,
					// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Float64Array's own sort, in place and numeric.
					durations: durations.subarray(0, seen.count).sort(),
					slowest
				}
			}))
		}),
		Array.getSomes
	)
}

// One operation's settled runs over some time.
export type Use = {
	readonly key: OperationKey
	readonly runs: number
	// What half its runs stayed within.
	readonly typicalMs: Duration.Duration
}

export type SlotUse = Use & {readonly at: number}

// What each operation did over these slots.
export function usesOf(slots: readonly (readonly RunColumns[])[], settled: Settled) {
	return Array.map(
		talliesOf(slots, settled),
		found =>
			({
				key: found.key,
				runs: found.tally.count,
				typicalMs: Duration.millis(rankOf(found.tally.durations, 50))
			}) satisfies Use
	)
}

// An operation over the whole range beside what it usually takes, with its newest failed run and its slowest.
export function countedRuns(
	key: OperationKey,
	tally: ReturnType<typeof talliesOf>[number]['tally'],
	usualMs: Option.Option<Duration.Duration>
) {
	return {
		newestFailure: tally.newestFailure,
		operation: CountedOperation.make({
			...Struct.pick(key, ['app', 'name', 'runtime']),
			count: tally.count,
			failures: tally.failures,
			p50Ms: Duration.millis(rankOf(tally.durations, 50)),
			p95Ms: Duration.millis(rankOf(tally.durations, 95)),
			totalMs: Duration.millis(tally.totalMs),
			usualMs
		}),
		slowest: tally.slowest
	}
}

export type CountedRuns = ReturnType<typeof countedRuns>
