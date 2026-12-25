import {Array, Duration, Number, Option, Record, Schema, Struct, pipe} from 'effect'
import type {HashSet} from 'effect'

import {HOURS} from '@deslop/components/wall'

import {AppName, CountedOperation, OperationKey, Runtime} from './contract.ts'

const Column = Schema.fromJsonString(Schema.Array(Schema.Finite))

// One operation's runs in one slot as columns, the oldest first: a month holds millions, which a record each would not fit in memory.
export type RunColumns = typeof RunColumns.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- A SQL row the run arithmetic reads in place.
export const RunColumns = Schema.Struct({
	app: AppName,
	at: Schema.Int,
	duration: Column,
	failed: Column,
	id: Column,
	name: Schema.String,
	rooted: Column,
	runtime: Runtime,
	start: Column
})

// How often an app ran in one quarter of an hour, counted from 1970.
export class QuarterRuns extends Schema.Class<QuarterRuns, {readonly brand: unique symbol}>('scope/QuarterRuns')({
	app: AppName,
	quarter: Schema.Int,
	runs: Schema.Int
}) {}

// The last week by quarters of an hour, up to the one under way, and those Scope was there to hear in.
export type Week = {
	readonly from: number
	readonly heard: HashSet.HashSet<number>
	readonly last: number
	readonly runs: readonly QuarterRuns[]
}

// Which runs a read counts: those started since `cutoff`, and before `until`, whose root has arrived, or whose export has had its minute to.
export type Settled = {readonly cutoff: number; readonly settledBefore: number; readonly until: number}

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
export function talliesOf(runs: readonly RunColumns[], settled: Settled) {
	return pipe(
		Array.groupBy(runs, OperationKey.id),
		Record.values,
		Array.map(columns => {
			const durations = new Float64Array(Number.sumAll(Array.map(columns, found => found.start.length)))
			const seen = {count: 0, failures: 0, newestFailure: Option.none<Run>(), slowest: Option.none<Run>(), totalMs: 0}
			for (const slot of columns) {
				Array.forEach(slot.start, (start, index) => {
					if (
						start < settled.cutoff ||
						start >= settled.until ||
						(slot.rooted[index] === 0 && start >= settled.settledBefore)
					) {
						return
					}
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

// In one hour of the range, the oldest being 0.
export type HourUse = Use & {readonly at: number}

// What each operation did in these runs.
export function usesOf(runs: readonly RunColumns[], settled: Settled) {
	return Array.map(
		talliesOf(runs, settled),
		found =>
			({
				key: found.key,
				runs: found.tally.count,
				typicalMs: Duration.millis(rankOf(found.tally.durations, 50))
			}) satisfies Use
	)
}

// What each operation did in every whole hour of a day that starts at the cutoff, the last with what a fast clock dated ahead. A slot can lie in two hours.
export function hourlyUses(runs: readonly RunColumns[], settled: Settled, slot: number): readonly HourUse[] {
	const hour = Duration.toMillis(Duration.hours(1))
	return Array.flatten(
		Array.makeBy(HOURS, at => {
			const cutoff = settled.cutoff + at * hour
			const until = at === Number.decrement(HOURS) ? settled.until : cutoff + hour
			return Array.map(
				usesOf(
					Array.filter(runs, found =>
						Number.between(found.at, {maximum: until / slot, minimum: Math.floor(cutoff / slot)})
					),
					{...settled, cutoff, until}
				),
				Struct.assign({at})
			)
		})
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
