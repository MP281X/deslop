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

import {activeWindow, expiredActivities, showPlan} from '#activities/policy.ts'
import {Activities} from '#activities/server.ts'
import {journeysOf} from '#connections/shared.ts'
import {alertsOf} from '#push/policy.ts'
import {asPushSaveError} from '#push/server.ts'
import {Rides} from '#rides/server.ts'

// Each round shows the day's Live Activities and sends the alerts that came due; one follows every registration and every change of the rides, and one each half minute.
export class Rounds extends Context.Service<Rounds>()('@deslop/trips/rounds/server/Rounds', {
	make: Effect.gen(function* () {
		const rides = yield* Rides
		const activities = yield* Activities
		const apns = yield* Apns

		// One round at a time.
		const tick = Semaphore.withPermit(
			yield* Semaphore.make(1),
			Effect.gen(function* () {
				if (!apns.enabled) return false
				const latest = yield* rides.list

				const now = yield* DateTime.now
				const journeys = journeysOf(latest)
				const before = yield* activities.list
				const starters = yield* activities.signedIn
				const state = {activities: before, starters}

				const alerts = Record.fromIterableWith(latest, ride =>
					Tuple.make(ride.id, alertsOf(ride, now, {rides: latest}))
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
		yield* everySoOften(
			'Push.round',
			{
				every: '30 seconds',
				failed: 'The push round failed',
				when: rides.changed.pipe(Stream.debounce('2 seconds'), Stream.merge(Stream.fromQueue(registered)))
			},
			tick
		)
		return {registered: Effect.asVoid(Queue.offer(registered, undefined)), tick}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
