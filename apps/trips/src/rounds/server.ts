import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Layer,
	Option,
	Predicate,
	Queue,
	Record,
	Semaphore,
	Stream,
	Tuple,
	pipe
} from 'effect'

import {Apns} from '@deslop/runtime/server/apns'
import {everySoOften} from '@deslop/runtime/server/rounds'

import {activeWindow, expiredActivities, resumed, showPlan} from '#activities/policy.ts'
import {Activities} from '#activities/server.ts'
import {flightIndex} from '#connections/shared.ts'
import {latestBoard, retryBoard} from '#flights/board.ts'
import {Flights} from '#flights/server.ts'
import {alertsOf} from '#push/policy.ts'
import {asPushSaveError} from '#push/server.ts'

// Each round shows the day's Live Activities and sends the alerts that came due; one follows every registration and every change of the flights, and one each half minute.
export class Rounds extends Context.Service<Rounds>()('@deslop/trips/rounds/server/Rounds', {
	make: Effect.gen(function* () {
		const flights = yield* Flights
		const activities = yield* Activities
		const apns = yield* Apns

		// One round at a time.
		const tick = Semaphore.withPermit(
			yield* Semaphore.make(1),
			Effect.gen(function* () {
				if (!apns.enabled) return false
				const latest = yield* latestBoard(flights.watch)
				if (Predicate.isUndefined(latest)) return false

				const now = yield* DateTime.now
				const journeys = flightIndex(latest.flights).journeys
				const before = yield* activities.list
				const starters = yield* activities.signedIn
				const state = {activities: resumed(yield* activities.list, journeys, yield* flights.returned), starters}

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
							Array.isReadonlyArrayNonEmpty(showPlan(state.starters, state.activities, journey, window))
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
				// Nothing reads an ended activity after two days or once its day left.
				yield* asPushSaveError(
					activities.forgetEnded({
						before: DateTime.subtractDuration(now, Duration.days(2)),
						days: Array.map(journeys, journey => Array.headNonEmpty(journey).id)
					})
				)
				return !Equal.equals(before, yield* activities.list)
			})
		)

		const registered = yield* Queue.sliding<void>(1)
		const flown = pipe(
			flights.watch,
			retryBoard,
			Stream.debounce('2 seconds'),
			Stream.catch(error =>
				Stream.fromEffectDrain(Effect.logWarning('The flights stopped reaching the push rounds', error))
			)
		)
		yield* everySoOften(
			'Push.round',
			{every: '30 seconds', failed: 'The push round failed', when: Stream.merge(flown, Stream.fromQueue(registered))},
			tick
		)
		return {registered: Effect.asVoid(Queue.offer(registered, undefined)), tick}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
