import {Command, Subscription} from '@effect/ui'

import {DateTime, Duration, Effect, Option, Schema, Stream, pipe} from 'effect'

import {AtomRegistry} from 'effect/reactivity'

import {TrackingResult} from './contract.ts'

import {FlightId} from '#flights/contract.ts'

const TRACKER_PROBLEMS = {
	busy: 'Trips is already checking that flight.',
	empty: 'FlightAware didn’t have a report for that flight.',
	failed: 'Couldn’t check FlightAware.',
	moved: 'That flight changed before the tracker check finished.',
	notTracked: 'There’s no flight to check right now.',
	off: 'FlightAware tracking is off.',
	paused: 'FlightAware isn’t answering. Try again in a few minutes.',
	spent: 'Trips has used this month’s FlightAware checks.',
	timedOut: 'The FlightAware check took too long.',
	unchanged: 'FlightAware didn’t have a newer report for that flight.'
} satisfies Record<Exclude<TrackingResult, 'checked'>, string>

export type TrackerPull = typeof TrackerPull.Type
export const TrackerPull = Schema.Struct({id: Schema.UndefinedOr(FlightId), pane: Schema.Literals(['list', 'detail'])})

export class CheckTracker extends Command.Service<CheckTracker>()('Trips/CheckTracker', {
	args: TrackerPull,
	group: ['pane'],
	success: TrackingResult
}) {}

export function trackerLayer<E, R>(
	service: Effect.Effect<
		{check: (registry: AtomRegistry.AtomRegistry, id: FlightId) => Effect.Effect<TrackingResult, E>},
		never,
		R
	>
) {
	return CheckTracker.toLayer(
		Effect.gen(function* () {
			const registry = yield* AtomRegistry.AtomRegistry
			const client = yield* service
			return (pull: TrackerPull) => {
				if (pull.id === undefined) return Effect.succeed<TrackingResult>('notTracked')
				return pipe(
					client.check(registry, pull.id),
					Effect.catch(error => Effect.as(Effect.logWarning('The tracker check failed', error), 'failed' as const)),
					Effect.timeoutOrElse({duration: '58 seconds', orElse: () => Effect.succeed<TrackingResult>('timedOut')})
				)
			}
		})
	)
}

export function trackerProblem(result: TrackingResult) {
	if (result === 'checked') return undefined
	return TRACKER_PROBLEMS[result]
}

export function gateCutover<M>(at: Option.Option<DateTime.Utc>, wake: (now: DateTime.Utc) => M) {
	return Option.getOrUndefined(
		Option.map(at, time =>
			Subscription.make('gate-expiry', DateTime.toEpochMillis(time), () =>
				Stream.fromEffect(
					Effect.gen(function* () {
						yield* Effect.sleep(Duration.max(Duration.zero, DateTime.distance(yield* DateTime.now, time)))
						return wake(DateTime.max(time, yield* DateTime.now))
					})
				)
			)
		)
	)
}
