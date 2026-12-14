import type {Equivalence} from 'effect'
import {Number, DateTime, Duration, Effect, Option, Stream} from 'effect'

import {TIME_FRAME_DURATIONS, type TimeFrame} from '@deslop/runtime/shared/time'

import {TelemetryError} from './contract.ts'
import {UNAVAILABLE} from './diagnostics.ts'

import {SLOTS} from '#activity/contract.ts'

// The slots of a range move on as each one passes, though nothing was written.
export function slotWake(range: TimeFrame) {
	return Stream.fromEffectRepeat(
		Effect.gen(function* () {
			const slot = Duration.toMillis(TIME_FRAME_DURATIONS[range]) / SLOTS
			yield* Effect.sleep(
				Duration.millis(Number.increment(slot - (DateTime.toEpochMillis(yield* DateTime.now) % slot)))
			)
		})
	)
}

// The tail every live telemetry read shares: only changed answers, as a span and one replaying stream.
export function sharedTail<A, E>(options: {
	readonly range: TimeFrame
	readonly same: Equivalence.Equivalence<A>
	readonly span: string
}) {
	return (stream: Stream.Stream<A, E>) =>
		stream.pipe(
			Stream.changesWith(options.same),
			Stream.mapError(cause => TelemetryError.make({cause: Option.some(cause), message: UNAVAILABLE})),
			Stream.withSpan(options.span, {attributes: {range: options.range, 'rpc.stream': true}}),
			Stream.share({capacity: 1, replay: 1, strategy: 'sliding'})
		)
}
