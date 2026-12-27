import {
	Array,
	Context,
	DateTime,
	Duration,
	Effect,
	Equal,
	HashSet,
	Layer,
	Option,
	Order,
	Queue,
	Semaphore,
	Stream,
	Struct,
	pipe
} from 'effect'

import {Apns} from '@deslop/runtime/server/apns'
import {NotificationDevices, Registered} from '@deslop/runtime/server/notifications'
import type {NoticeId} from '@deslop/runtime/server/notifications'
import {everySoOften} from '@deslop/runtime/server/rounds'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'

import {ActivitySnapshot} from '#activities/contract.ts'
import {
	activeWindow,
	cancellationsTold,
	noticeOf,
	expiredActivities,
	leavesIsland,
	showPlan
} from '#activities/policy.ts'
import {Activities} from '#activities/server.ts'
import {journeysOf} from '#connections/shared.ts'
import type {PushBundle} from '#push/contract.ts'
import {PushError} from '#push/contract.ts'
import {alertsOf} from '#push/policy.ts'
import {asPushReadError, asPushSaveError} from '#push/server.ts'
import type {RideList} from '#rides/contract.ts'
import {Rides} from '#rides/server.ts'
import {cancelledOf} from '#rides/shared.ts'

function coveredByActivity(day: {journey: RideList; plans: ReturnType<typeof showPlan>}) {
	return Array.some(
		day.plans,
		plan => plan.target.bundle === bundleIds('trips').release && Option.isSome(plan.covering)
	)
		? day.journey
		: []
}

// A running activity owns its journey's alerts even during a retry. Never try
// a second route just because Apple hasn't answered the first one.
const cancellations = Effect.fnUntraced(function* (
	devices: NotificationDevices['Service'],
	rides: RideList,
	round: {covered: RideList; now: DateTime.Utc}
) {
	const notices = pipe(
		rides,
		Array.filter(cancelledOf),
		Array.flatMap(ride => Array.cartesianWith([ride.id], alertsOf(ride, round.now, {rides}), noticeOf))
	)
	if (Array.isArrayEmpty(notices)) return {notified: false, told: HashSet.empty<NoticeId>()}
	const current = yield* asPushReadError(devices.list)
	const told = cancellationsTold(current, notices)
	const covered = HashSet.fromIterable<string>(Array.map(round.covered, Struct.get('id')))
	const due = Array.filter(notices, notice => !HashSet.has(told, notice.id) && !HashSet.has(covered, notice.thread))
	const phones = Array.filter(current, device => Option.isNone(device.starts))
	if (Array.isArrayEmpty(due) || Array.isArrayEmpty(phones)) return {notified: false, told}
	const signed = yield* Effect.mapError(devices.signedIn(phones), cause =>
		PushError.make({cause: Option.some(cause), message: 'The signed-in phones could not be read.'})
	)
	if (!Array.isArrayNonEmpty(signed.kept)) return {notified: false, told}
	const phone = Array.max(
		signed.kept,
		Order.mapInput(Order.Number, (device: Registered) => device.registeredAt)
	)
	yield* devices.deliver(Registered.plan(phone, due, round.now, {cooldown: Duration.zero}), 'trips')
	// A launch later in this round must not repeat an ordinary notification.
	return {notified: true, told: HashSet.union(told, HashSet.fromIterable(Array.map(due, Struct.get('id'))))}
})

// Each round shows the day's Live Activities and sends the alerts that came due; one follows every registration and every change of the rides, and one each half minute.
export class Rounds extends Context.Service<Rounds>()('@deslop/trips/rounds/server/Rounds', {
	make: Effect.gen(function* () {
		const rides = yield* Rides
		const activities = yield* Activities
		const apns = yield* Apns
		const devices = yield* NotificationDevices

		// One round at a time.
		const round = yield* Semaphore.make(1)
		const tick = round.withPermit(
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
				// Between travel days only a pending cancellation needs Gateway.
				const starters = yield* Array.isArrayEmpty(open) &&
				Array.every(before, activity => Option.isSome(activity.endedAt))
					? Effect.succeed([])
					: activities.signedIn
				// When windows overlap, keep a single journey on the Island. A finished window cannot suppress another start.
				const active = pipe(
					open,
					Array.findFirst(day => {
						const plans = showPlan(starters, before, day.journey, day.window)
						return Array.isArrayNonEmpty(plans) ? Option.some({...day, plans}) : Option.none()
					}),
					Option.toArray
				)
				const alerts = yield* cancellations(devices, latest, {covered: Array.flatMap(active, coveredByActivity), now})
				yield* Effect.forEach(
					expiredActivities(before, Array.map(active, Struct.get('journey')), now),
					activity => activities.finish(activity, now),
					{concurrency: 1, discard: true}
				)
				yield* Effect.forEach(
					active,
					day =>
						activities.show(day.journey, day.window, now, {
							activities: before,
							plans: day.plans,
							rides: latest,
							told: alerts.told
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
				return alerts.notified || !Equal.equals(before, yield* activities.list)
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
		return {
			registered: Effect.asVoid(Queue.offer(registered, undefined)),
			// Never snapshot the gap between a start reaching the phone and its commit.
			running: Effect.fn('Rounds.running')(
				function* (app: {bundle: PushBundle}) {
					const asOf = yield* DateTime.now
					return ActivitySnapshot.make({asOf, running: yield* activities.running(app)})
				},
				effect => round.withPermit(effect)
			),
			tick
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
