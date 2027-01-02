import {Array, DateTime, Duration, Equal, Function, HashSet, Number, Option, Record, String, Struct, pipe} from 'effect'

import {Notice, NoticeId, Registered, Step} from '@deslop/runtime/server/notifications'
import {bundleIds} from '@deslop/runtime/shared/bundle-id'

import type {Activity, ActivityProps, ActivityLeg} from '#activities/contract.ts'
import {gaveWay} from '#connections/shared.ts'
import {dayEndOf} from '#day/shared.ts'
import {autoStartOf, stepOf, stillArriving, stillBoarding} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import type {Alert} from '#push/policy.ts'
import type {Ride, RideId, RideList} from '#rides/contract.ts'
import {cancelledOf, departureOf, gateAt, HOUR, labelled, line, postOf, routeOf, titleOf} from '#rides/shared.ts'

// ActivityKit ends a Live Activity after eight hours; half an hour stays in reserve for delays.
const ACTIVITY_LIFETIME = Duration.hours(7.5)

// An app's push-to-start token, on the phone that registered last.
export type Starter = {bundle: string; device: Registered}

export function startersOf(devices: readonly Registered[]): readonly Starter[] {
	return Array.flatMap(devices, device => Option.toArray(Option.map(device.starts, bundle => ({bundle, device}))))
}

// Whether an app's phone is still in with the same session, whatever its token turned into meanwhile, rather than signed in again.
export function isSameSession(one: Registered, other: Registered) {
	return Equal.equals(one.starts, other.starts) && Equal.equals(one.session, other.session)
}

export type Span = {end: DateTime.Utc; start: DateTime.Utc}

// An activity covers the window while ActivityKit keeps it alive, unless it ended before the window began.
export function holds(activity: Activity, window: Span) {
	if (pipe(activity.startedAt, DateTime.addDuration(ACTIVITY_LIFETIME), DateTime.isLessThan(window.end))) return false
	return Option.match(activity.endedAt, {
		onNone: Function.constTrue,
		onSome: ended => DateTime.isGreaterThanOrEqualTo(ended, window.start)
	})
}

// An alert as the phone's receipts know it: a delay and a connection count down in steps, each told once, however the estimate drifts back; the others are told again when their value changes.
export function noticeOf(id: RideId, alert: Alert) {
	const value = Option.getOrElse(alert.value, Function.constant(''))
	const steps = alert.category === 'delay' || alert.category === 'connection'
	return Notice.make({
		body: alert.body,
		id: NoticeId.make(`${id}:${alert.category}${steps ? `:${value}` : ''}`),
		lasting: true,
		path: Option.some(`/day/${id}`),
		revision: Option.some(value),
		thread: id,
		title: alert.title
	})
}

// Both release tokens reach the same phone. The receipt belongs to the cancellation, not its delivery path.
export function cancellationsTold(devices: readonly Registered[], cancellations: readonly Notice[]) {
	const current = Record.fromIterableBy(cancellations, Struct.get('id'))
	return pipe(
		devices,
		Array.filter(device => Option.isNone(device.starts) || Option.contains(device.starts, bundleIds('trips').release)),
		Array.flatMap(Struct.get('receipts')),
		// A receipt without a departure covers the whole ride. Otherwise a rebooking can be cancelled in turn.
		Array.filter(receipt =>
			pipe(
				current,
				Record.get(receipt.id),
				Option.exists(notice => String.isEmpty(receipt.print) || receipt.print === Notice.print(notice))
			)
		),
		Array.map(Struct.get('id')),
		HashSet.fromIterable
	)
}

// The first change the phone was not told. The others stay due for the next round.
export function ridingOf(device: Registered, notices: readonly Notice[], now: DateTime.Utc) {
	const plan = Registered.plan(device, notices, now, {cooldown: Duration.zero})
	return pipe(
		plan.steps,
		Array.findFirst(Step.isAnyOf(['Send'])),
		Option.map(step => ({
			notice: step.notice,
			told: Registered.make(
				Struct.assign(device, {
					receipts: [...Array.filter(plan.kept, receipt => receipt.id !== step.receipt.id), step.receipt]
				})
			)
		}))
	)
}

export type ActivityWindow = {end: DateTime.Utc; leg: ActivityLeg; start: DateTime.Utc}

// The day's activity, from its start to a quarter of an hour after the last landing, or an hour after a cancellation was read. A day longer than ActivityKit's eight hours hands over to a second activity at a moment both can cover: the last takeoff then, or else midway, so neither runs out on a late start. Longer journeys keep alternating slots at the same cadence. Once handed over, the second one keeps the day however the estimates move, as the first cannot come back.
export function activeWindow(journey: Journey, now: DateTime.Utc, activities: readonly Activity[]) {
	function covers(window: ActivityWindow) {
		return DateTime.isLessThanOrEqualTo(window.start, now) && DateTime.isLessThan(now, window.end)
	}
	const start = autoStartOf(journey)
	const landed = dayEndOf(journey)
	const current = stepOf(journey, now)
	const end = pipe(
		current.ride.live,
		Option.filter(live => live.state === 'cancelled'),
		Option.map(live =>
			pipe(
				Option.getOrElse(live.statusCheckedAt, () => live.checkedAt),
				DateTime.addDuration(HOUR),
				DateTime.min(landed)
			)
		),
		Option.getOrElse(() =>
			stillBoarding(current) || stillArriving(current, now)
				? DateTime.max(landed, DateTime.addDuration(now, Duration.minutes(15)))
				: landed
		)
	)
	const leg = Array.some(
		activities,
		activity =>
			activity.rideId === Array.headNonEmpty(journey).id &&
			activity.leg === 'arrival' &&
			Option.isNone(activity.endedAt)
	)
		? 'arrival'
		: 'departure'
	if (pipe(start, DateTime.distance(end), Duration.isLessThanOrEqualTo(ACTIVITY_LIFETIME))) {
		return Array.findFirst([{end, leg, start}] satisfies ActivityWindow[], covers)
	}
	const latest = DateTime.addDuration(start, ACTIVITY_LIFETIME)
	const earliest = DateTime.subtractDuration(end, ACTIVITY_LIFETIME)
	if (DateTime.isGreaterThan(earliest, latest)) {
		if (DateTime.isLessThan(now, start) || !DateTime.isLessThan(now, end)) return Option.none<ActivityWindow>()
		const index = Math.floor(Duration.toMillis(DateTime.distance(start, now)) / Duration.toMillis(ACTIVITY_LIFETIME))
		const opening = DateTime.addDuration(start, Duration.times(ACTIVITY_LIFETIME, index))
		return Option.some<ActivityWindow>({
			end: DateTime.min(end, DateTime.addDuration(opening, ACTIVITY_LIFETIME)),
			leg: Number.remainder(index, 2) === 0 ? 'departure' : 'arrival',
			start: opening
		})
	}
	const cut = pipe(
		journey,
		Array.map(ride => DateTime.addDuration(departureOf(ride), Duration.minutes(45))),
		Array.filter(at => DateTime.between(at, {maximum: latest, minimum: earliest})),
		Array.last,
		Option.getOrElse(() =>
			DateTime.addDuration(earliest, pipe(earliest, DateTime.distance(latest), Duration.divideUnsafe(2)))
		)
	)
	return Array.findFirst(
		[
			{end: cut, leg, start},
			{end, leg: 'arrival', start: cut}
		] satisfies ActivityWindow[],
		covers
	)
}

// Whether a day's cancelled, diverted or missed ride gave way and its own running activity already said so, so the replacement or next day's takes the Island.
export function leavesIsland(journey: Journey, rides: RideList, now: DateTime.Utc, activities: readonly Activity[]) {
	const step = stepOf(journey, now)
	if (!Array.contains(['cancelled', 'diverted', 'missed'] as const, step.phase) || !gaveWay(step.ride, rides, now)) {
		return false
	}
	return !Array.some(
		activities,
		item =>
			item.rideId === journey[0].id &&
			Option.isNone(item.endedAt) &&
			Option.exists(item.props, props => props.phase !== step.phase)
	)
}

// Per app: refresh the activity that covers the window, or start one with the app's push-to-start token; an ended one stays ended, and a day whose every ride is cancelled only shows its cancellation on a running one. A day's activities are kept under its first ride.
export function showPlan(
	starters: readonly Starter[],
	activities: readonly Activity[],
	journey: Journey,
	window: Span & {leg: ActivityLeg}
) {
	const id = Array.headNonEmpty(journey).id
	return pipe(
		starters,
		Array.map(target => ({
			covering: Array.findFirst(
				activities,
				item => item.bundle === target.bundle && item.rideId === id && item.leg === window.leg && holds(item, window)
			),
			target
		})),
		Array.filter(plan =>
			Option.match(plan.covering, {
				onNone: () => !Array.every(journey, cancelledOf),
				onSome: activity => Option.isNone(activity.endedAt)
			})
		)
	)
}

// Running activities whose window has passed, or whose day is gone.
export function expiredActivities(activities: readonly Activity[], journeys: readonly Journey[], now: DateTime.Utc) {
	return Array.filter(
		activities,
		activity =>
			Option.isNone(activity.endedAt) &&
			!pipe(
				journeys,
				Array.findFirst(journey => Array.headNonEmpty(journey).id === activity.rideId),
				Option.flatMap(journey => activeWindow(journey, now, activities)),
				Option.exists(window => window.leg === activity.leg)
			)
	)
}

// The notification that comes with an activity the server starts; iOS shows none without one.
export function startAlert(ride: Ride, now: DateTime.Utc) {
	return {
		body: line([Option.some(routeOf(ride)), labelled(postOf(ride), gateAt(ride, now).current)]),
		title: titleOf(ride)
	}
}

// What the phone draws from now on by its own clock, whatever it was told: a leg that arrived is gone, one that left no longer says when to go or from where, nothing after a held leg shows but the change to it, and nobody sees the phase of a day that moves by the clock.
export function seenOf(props: ActivityProps, now: DateTime.Utc) {
	const boards = Option.map(props.held, () => props.phase === 'boarding')
	const passed = Option.isSome(boards)
		? 0
		: pipe(
				props.legs,
				Array.takeWhile(leg => DateTime.isLessThanOrEqualTo(leg.arrivesAt, now)),
				Array.length,
				Number.min(Number.decrement(props.legs.length))
			)
	const legs = Array.drop(props.legs, passed)
	return {
		boards,
		// The ride to change to, where a held one on its way is all else that shows.
		change: pipe(
			Array.get(legs, 1),
			Option.filter(() => Option.contains(boards, false)),
			Option.map(Struct.pick(['from', 'post', 'title']))
		),
		done: props.done,
		legs: Array.map(Option.isSome(boards) ? Array.take(legs, 1) : legs, (leg, index) => ({
			...Struct.pick(leg, [
				'arrives',
				'arrivesAt',
				'arrivesWas',
				'changes',
				'coach',
				'departs',
				'departsWas',
				'from',
				'glyph'
			]),
			...Struct.pick(leg, ['problem', 'seat', 'title', 'to']),
			// Where it gets in, which shows where no ride follows.
			alights: Option.filter(leg.alights, () => Option.isNone(leg.onward) && Number.increment(index) === legs.length),
			// Told on the way to a leg that is drawn. Of one that is not, only where it is boarded.
			onward: pipe(
				leg.onward,
				Option.filter(() => !Option.contains(boards, true)),
				Option.map(onward =>
					Number.increment(index) < legs.length
						? onward
						: {...onward, text: '', tone: Option.filter(onward.tone, tone => tone === 'error')}
				)
			),
			// The leg after this one shows its platform until this one arrives, even once it left.
			waiting: pipe(
				leg,
				Struct.pick(['departsAt', 'goAt', 'late', 'paces', 'post']),
				Option.liftPredicate(
					() =>
						index > 0 ||
						Option.isSome(leg.problem) ||
						Option.getOrElse(boards, () => DateTime.isGreaterThan(leg.departsAt, now))
				)
			)
		})),
		// Its operator can say it arrived before its time.
		over:
			props.phase === 'landed' ||
			(Option.isNone(boards) && Array.every(props.legs, leg => DateTime.isLessThanOrEqualTo(leg.arrivesAt, now)))
	}
}

// How long after its report ran out a phone out of reach still calls a platform the one to stand at. Each update moves that moment, so this is also how often one is sent for nothing else; a phone in reach is told of a quiet report at once.
export const PATIENCE = Duration.minutes(10)

// Whether the phone would call a platform the last one seen while its report still holds.
export function lapses(shown: ActivityProps, next: ActivityProps) {
	return Option.exists(Option.all({next: next.freshUntil, shown: shown.freshUntil}), until =>
		DateTime.isLessThan(until.shown, DateTime.subtractDuration(until.next, PATIENCE))
	)
}

// A new colour, platform, problem or departure comes at once, since a train is missed by minutes, and so does a held ride that leaves; anything else, a moved landing included, may wait for the phone.
export function urgencyOf(seen: ReturnType<typeof seenOf>) {
	return {
		boards: seen.boards,
		departs: Array.map(seen.legs, Struct.get('departs')),
		paces: Array.map(seen.legs, leg => Option.map(leg.waiting, Struct.get('paces'))),
		posts: Array.map(
			[
				...Array.map(seen.legs, leg => Option.flatMap(leg.waiting, Struct.get('post'))),
				...Array.map(seen.legs, leg => Option.flatMap(leg.onward, Struct.get('post'))),
				Option.flatMap(seen.change, Struct.get('post'))
			],
			Option.flatMap(Struct.get('value'))
		),
		problems: Array.map(seen.legs, leg => [leg.problem, Option.flatMap(leg.onward, Struct.get('tone'))])
	}
}
