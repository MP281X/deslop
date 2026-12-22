import {
	Array,
	DateTime,
	Duration,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Order,
	Predicate,
	Schema,
	Struct,
	pipe
} from 'effect'

import {AppName, Runtime} from '@deslop/runtime/shared/activity'

import {CountedOperation, OperationKey} from './contract.ts'
import {classifyOperationState} from './shared.ts'

export type Column = typeof Column.Type
export const Column = Schema.fromJsonString(Schema.Array(Schema.Finite))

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

export type Run = {readonly duration: number; readonly failed: boolean; readonly id: number; readonly start: number}

// Each settled run of an operation's slots, the oldest first.
function eachRun(slots: readonly RunColumns[], settled: Settled, visit: (run: Run) => void) {
	for (const columns of slots) {
		Array.forEach(columns.start, (start, index) => {
			if (start < settled.cutoff || (columns.rooted[index] === 0 && start >= settled.settledBefore)) return
			visit({
				duration: columns.duration[index] ?? 0,
				failed: columns.failed[index] === 1,
				id: columns.id[index] ?? 0,
				start
			})
		})
	}
}

// The nearest rank in sorted durations: the least that `percent` of a hundred runs stayed within.
function rankOf(sorted: Float64Array, percent: number) {
	return sorted[Number.max(0, Number.decrement(Math.ceil((sorted.length * percent) / 100)))] ?? 0
}

function newer(run: Run, found: Run) {
	return run.start > found.start || (run.start === found.start && run.duration > found.duration)
}

// What an operation's settled runs add up to; none when none has settled.
function tallyOf(slots: readonly RunColumns[], settled: Settled) {
	const durations = new Float64Array(Number.sumAll(Array.map(slots, columns => columns.start.length)))
	const seen = {
		count: 0,
		failures: 0,
		// Places in the sequence of runs, counted from one; none yet is zero.
		firstFailure: 0,
		lastFailure: 0,
		lastPass: 0,
		newest: Option.none<Run>(),
		newestFailure: Option.none<Run>(),
		oldest: Option.none<Run>(),
		slowest: Option.none<Run>()
	}
	eachRun(slots, settled, run => {
		durations[seen.count] = run.duration
		seen.count += 1
		if (Option.isNone(seen.oldest)) seen.oldest = Option.some(run)
		seen.newest = Option.some(run)
		if (!Option.exists(seen.slowest, found => found.duration >= run.duration)) seen.slowest = Option.some(run)
		if (!run.failed) {
			seen.lastPass = seen.count
			return
		}
		seen.failures += 1
		if (seen.firstFailure === 0) seen.firstFailure = seen.count
		seen.lastFailure = seen.count
		if (!Option.exists(seen.newestFailure, found => !newer(run, found))) seen.newestFailure = Option.some(run)
	})
	return Option.map(Option.all(Struct.pick(seen, ['newest', 'oldest', 'slowest'])), found => ({
		...seen,
		...found,
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- Float64Array's own sort, in place and numeric.
		durations: durations.subarray(0, seen.count).sort()
	}))
}

// One operation's settled runs in one slot.
export type SlotUse = {
	readonly at: number
	readonly durationMs: Duration.Duration
	readonly failures: number
	readonly key: OperationKey
	readonly runs: number
}

// One slot as a range keeps it. A slot whose runs have all settled adds up once.
export function runSlot(at: number, until: Option.Option<DateTime.Utc>, runs: readonly RunColumns[]) {
	const added = MutableRef.make(Option.none<readonly SlotUse[]>())
	return {
		at,
		runs,
		uses: (settled: Settled) =>
			Option.getOrElse(MutableRef.get(added), () => {
				const uses = pipe(
					runs,
					Array.map(columns => Option.map(tallyOf([columns], settled), tally => ({...tally, columns}))),
					Array.getSomes,
					Array.map(
						tally =>
							({
								at,
								durationMs: Duration.millis(rankOf(tally.durations, 95)),
								failures: tally.failures,
								key: OperationKey.of(tally.columns),
								runs: tally.count
							}) satisfies SlotUse
					)
				)
				if (Option.exists(until, end => DateTime.toEpochMillis(end) <= settled.settledBefore)) {
					MutableRef.set(added, Option.some(uses))
				}
				return uses
			})
	}
}

// Every operation of a range that settled a run, in the order they first ran.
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
		Array.map(columns => Option.map(tallyOf(columns, settled), tally => ({key: OperationKey.of(columns[0]), tally}))),
		Array.getSomes,
		Array.sortBy(
			Order.mapInput(Order.Number, counted => counted.tally.oldest.start),
			Order.mapInput(Order.Number, counted => counted.tally.oldest.id)
		)
	)
}

// An operation over the whole range beside what it usually takes, with its newest failed run and its slowest.
export function countedRuns(
	key: OperationKey,
	tally: ReturnType<typeof talliesOf>[number]['tally'],
	usualMs: Option.Option<Duration.Duration>
) {
	const p50Ms = Duration.millis(rankOf(tally.durations, 50))
	return {
		latest: tally.newest.start,
		newestFailure: tally.newestFailure,
		operation: CountedOperation.make({
			...Struct.pick(key, ['app', 'name', 'runtime']),
			count: tally.count,
			failures: tally.failures,
			p50Ms,
			p95Ms: Duration.millis(rankOf(tally.durations, 95)),
			state: classifyOperationState({
				count: tally.count,
				failures: tally.failures,
				interleavedPasses:
					tally.failures === 0 ? 0 : Number.increment(tally.lastFailure - tally.firstFailure) - tally.failures,
				p50Ms,
				trailingFailures: tally.count - tally.lastPass,
				trailingPasses: tally.count - tally.lastFailure,
				usualMs
			}),
			usualMs
		}),
		slowest: tally.slowest
	}
}

export type CountedRuns = ReturnType<typeof countedRuns>

const byStart = Order.mapInput(Order.Number, (run: Run) => run.start)
const byArrival = Order.mapInput(Order.Number, (run: Run) => run.id)
const slowestFirst = Order.combineAll([
	Order.mapInput(Order.flip(Order.Number), (run: Run) => run.duration),
	byStart,
	byArrival
])
const newestFirst = Order.flip(Order.combine(byStart, byArrival))
const newestFailureFirst = Order.combine(Order.flip(byStart), slowestFirst)

// The first runs in an order without sorting them all: a busy route runs hundreds of thousands of times a month.
function leading(limit: number, order: Order.Order<Run>) {
	const held = Array.empty<Run>()
	return {
		add(run: Run) {
			const last = held[Number.decrement(limit)]
			if (Predicate.isNotUndefined(last) && order(run, last) >= 0) return
			// oxlint-disable-next-line @deslop/lint/no-native-method-call -- One held array, changed in place in a loop over every run.
			held.splice(
				Array.countBy(held, kept => order(kept, run) <= 0),
				0,
				run
			)
			held.length = Number.min(held.length, limit)
		},
		held
	}
}

// The runs a route lists, twenty at most and the slowest first: its ten newest failures, its five newest runs, then its slowest.
export function keptRuns(slots: readonly RunColumns[], settled: Settled) {
	const failures = leading(10, newestFailureFirst)
	const newest = leading(5, newestFirst)
	const slowest = leading(20, slowestFirst)
	eachRun(slots, settled, run => {
		if (run.failed) failures.add(run)
		newest.add(run)
		slowest.add(run)
	})
	return pipe(
		[...failures.held, ...newest.held, ...slowest.held],
		Array.dedupeWith((left, right) => left.id === right.id),
		Array.take(20),
		Array.sort(slowestFirst)
	)
}
