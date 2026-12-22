import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Layer,
	Option,
	Predicate,
	Queue,
	Record,
	Schedule,
	Semaphore,
	Stream,
	Tuple,
	pipe
} from 'effect'

import {SqlClient} from 'effect/sql'

import {Apns} from '@deslop/runtime/server/apns'
import {detached, withOutcome} from '@deslop/runtime/shared/spans'

import {activeWindow, expiredActivities, resumed, showPlan} from '#activities/policy.ts'
import {Activities} from '#activities/server.ts'
import type {RoundState} from '#activities/server.ts'
import {flightIndex} from '#connections/shared.ts'
import {latestBoard, retryBoard} from '#flights/board.ts'
import {Flights} from '#flights/server.ts'
import {alertsOf} from '#push/policy.ts'
import {Push, asPushSaveError} from '#push/server.ts'

// Each round shows the day's Live Activities and sends the alerts that came due; one follows every registration and every change of the flights, and one each half minute.
export class Rounds extends Context.Service<Rounds>()('@deslop/trips/rounds/server/Rounds', {
	make: Effect.gen(function* () {
		const sql = yield* SqlClient.SqlClient
		const flights = yield* Flights
		const push = yield* Push
		const activities = yield* Activities
		const apns = yield* Apns

		const roundState = Effect.gen(function* () {
			const currentActivities = yield* activities.list
			const devices = yield* push.devices
			return {activities: currentActivities, devices} satisfies RoundState
		})

		const ticking = yield* Semaphore.make(1)
		const tick = Effect.ignore(
			detached(
				'Push.round',
				pipe(
					Effect.gen(function* () {
						if (!apns.enabled) return
						const latest = yield* latestBoard(flights.watch)
						if (Predicate.isUndefined(latest)) return

						const now = yield* DateTime.now
						const journeys = flightIndex(latest.flights).journeys
						const saved = yield* roundState
						const state = {...saved, activities: resumed(saved.activities, journeys, yield* flights.returned)}

						const alerts = Record.fromIterableWith(latest.flights, flight =>
							Tuple.make(flight.id, alertsOf(flight, now, latest))
						)
						// When windows overlap, keep a single journey on the Island. A finished window cannot suppress another start.
						const active = pipe(
							journeys,
							Array.findFirst(journey => {
								const window = Option.getOrUndefined(activeWindow(journey, now))
								return (
									Predicate.isNotUndefined(window) &&
									Array.isReadonlyArrayNonEmpty(showPlan(state.devices, state.activities, journey, window))
								)
							}),
							Option.toArray
						)
						yield* Effect.forEach(
							expiredActivities(state.activities, active, now),
							activity => activities.finish(activity, now),
							{concurrency: 1, discard: true}
						)
						yield* Effect.forEach(
							active,
							journey =>
								Option.match(activeWindow(journey, now), {
									onNone: () => Effect.void,
									onSome: window => activities.show(journey, window, now, state, {alerts})
								}),
							{concurrency: 1, discard: true}
						)
						// Nothing reads an ended activity after two days or once its day left, or the alerts of a flight gone for good; one deleted a moment ago may come back, and must not be told twice.
						const kept = yield* flights.kept
						yield* pipe(
							Effect.andThen(
								activities.forgetEnded({
									before: DateTime.subtractDuration(now, Duration.days(2)),
									days: Array.map(journeys, journey => Array.headNonEmpty(journey).id)
								}),
								push.forgetAlertsExcept(kept)
							),
							sql.withTransaction,
							asPushSaveError
						)
					}),
					Semaphore.withPermit(ticking),
					withOutcome
				)
			),
			{log: 'Warn', message: 'The push round failed'}
		)

		yield* tick.pipe(Effect.repeat(Schedule.spaced('30 seconds')), Effect.forkScoped)
		yield* Effect.forkScoped(
			pipe(
				flights.watch,
				retryBoard,
				Stream.debounce('2 seconds'),
				Stream.runForEach(() => tick),
				Effect.ignore({log: 'Warn', message: 'The flights stopped reaching the push rounds'})
			)
		)

		const registered = yield* Queue.sliding<void>(1)
		yield* Queue.take(registered).pipe(Effect.andThen(tick), Effect.forever, Effect.forkScoped)
		return {registered: Effect.asVoid(Queue.offer(registered, undefined)), tick}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
