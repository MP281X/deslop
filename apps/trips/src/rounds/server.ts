import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	Layer,
	Option,
	Queue,
	Semaphore,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Apns} from '@deslop/runtime/server/apns'
import {everySoOften} from '@deslop/runtime/server/rounds'

import {activeWindow, expiredActivities, leavesIsland, showPlan} from '#activities/policy.ts'
import {Activities} from '#activities/server.ts'
import {journeysOf} from '#connections/shared.ts'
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
				const open = pipe(
					journeys,
					Array.filter(journey => !leavesIsland(journey, latest, now, before)),
					Array.map(journey => Option.all({journey: Option.some(journey), window: activeWindow(journey, now, before)})),
					Array.getSomes
				)
				// Between travel days nothing is shown, so Gateway is not asked who is signed in.
				const starters = yield* Array.isArrayEmpty(open) &&
				Array.every(before, activity => Option.isSome(activity.endedAt))
					? Effect.succeed([])
					: activities.signedIn
				// When windows overlap, keep a single journey on the Island. A finished window cannot suppress another start.
				const active = Option.toArray(
					Array.findFirst(open, day =>
						Array.isReadonlyArrayNonEmpty(showPlan(starters, before, day.journey, day.window))
					)
				)
				yield* Effect.forEach(
					expiredActivities(before, Array.map(active, Struct.get('journey')), now),
					activity => activities.finish(activity, now),
					{concurrency: 1, discard: true}
				)
				yield* Effect.forEach(
					active,
					day => activities.show(day.journey, day.window, now, {activities: before, rides: latest, starters}),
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
