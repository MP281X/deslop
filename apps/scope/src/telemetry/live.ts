import type {Equivalence} from 'effect'
import {Array, DateTime, Duration, Effect, Number, Option, Schema, Stream, pipe} from 'effect'

import type {SqlClient} from 'effect/sql'
import {SqlSchema} from 'effect/sql'

import {TIME_FRAME_DURATIONS, type TimeFrame} from '@deslop/runtime/shared/time'

import {Span} from './contract.ts'
import {toTelemetryError, type ReadFailure} from './diagnostics.ts'
import {finite} from './numbers.ts'

import {SLOTS} from '#activity/contract.ts'

// The slots of a range move on as each one passes, though nothing was written; a minute at most, since what a fast clock dated ahead comes due in between.
export function slotWake(range: TimeFrame) {
	return Stream.fromEffectRepeat(
		Effect.gen(function* () {
			const step = Number.min(
				Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS,
				Duration.toMillis(Duration.minutes(1))
			)
			yield* Effect.sleep(
				Duration.millis(Number.increment(step - (DateTime.toEpochMillis(yield* DateTime.now) % step)))
			)
		})
	)
}

// When a range's reads may have changed: on a write, and at the moment the oldest trace leaves the frame or a trace settles, and at least once a minute.
export function rangeChanges(sql: SqlClient.SqlClient, range: TimeFrame) {
	const listChanges = SqlSchema.findOne({
		Request: Schema.Struct({cutoff: Span.fields.start, settledBefore: Span.fields.start}),
		Result: Schema.Struct({
			oldest: Schema.OptionFromNullOr(Span.fields.start),
			unsettled: Schema.OptionFromNullOr(Span.fields.start)
		}),
		execute: query => sql`SELECT
			(SELECT min(start) FROM traces WHERE NOT waits AND start >= ${query.cutoff} AND ${finite(sql, sql`start`)}) AS oldest,
			(SELECT min(start) FROM traces WHERE NOT waits AND NOT rooted AND start >= ${query.settledBefore}
				AND ${finite(sql, sql`start`)}) AS unsettled`
	})
	const deadlines = Stream.fromEffectRepeat(
		Effect.gen(function* () {
			const now = yield* DateTime.now
			const next = yield* listChanges({
				cutoff: DateTime.subtractDuration(now, TIME_FRAME_DURATIONS[range]),
				settledBefore: DateTime.subtractDuration(now, Duration.minutes(1))
			})
			// A run that arrives late can settle before the next one due, so no wait is longer than a minute and each ends in a read.
			yield* pipe(
				[
					Option.map(next.oldest, DateTime.addDuration(TIME_FRAME_DURATIONS[range])),
					Option.map(next.unsettled, DateTime.addDuration(Duration.minutes(1)))
				],
				Array.getSomes,
				Array.map(due => DateTime.distance(now, due)),
				Array.map(Duration.sum(Duration.millis(1))),
				Array.reduce(Duration.minutes(1), Duration.min),
				Effect.sleep
			)
		})
	)
	return Stream.mergeAll([sql.reactive(['traces'], Effect.void), deadlines, slotWake(range)], {
		concurrency: 'unbounded'
	})
}

// How soon a range's reads may run again after a write: a second over an hour, a sixtieth of a slot over longer ranges, and at most half a minute, so a week's view never keeps a core busy while its slots barely move.
export function paceOf(range: TimeFrame) {
	return Duration.millis(
		Number.clamp(Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS / SLOTS, {maximum: 30_000, minimum: 1000})
	)
}

// The tail every live telemetry read shares: only changed answers, as a span and one replaying stream.
export function sharedTail<A, E extends ReadFailure>(options: {
	readonly range: string
	readonly same: Equivalence.Equivalence<A>
	readonly span: string
}) {
	return (stream: Stream.Stream<A, E>) =>
		stream.pipe(
			Stream.changesWith(options.same),
			Stream.mapError(toTelemetryError),
			Stream.withSpan(options.span, {attributes: {range: options.range, 'rpc.stream': true}}),
			Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
		)
}
