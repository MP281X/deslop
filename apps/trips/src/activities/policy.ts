import {Array, DateTime, Duration, Equal, Function, HashMap, Number, Option, Struct, pipe} from 'effect'

import {Notice, NoticeId, Registered, Step} from '@deslop/runtime/server/notifications'

import type {Activity, ActivityProps, ActivityLeg} from '#activities/contract.ts'
import {dayEndOf} from '#day/shared.ts'
import type {Flight, FlightId} from '#flights/contract.ts'
import {cancelledOf, departureOf, gateAt, HOUR, labelled, line, postOf, routeOf, titleOf} from '#flights/shared.ts'
import {autoStartOf, stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import type {Alert} from '#push/policy.ts'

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
export function noticeOf(id: FlightId, alert: Alert) {
	const value = Option.getOrElse(alert.value, Function.constant(''))
	const steps = alert.category === 'delay' || alert.category === 'connection'
	return Notice.make({
		body: alert.body,
		id: NoticeId.make(`${id}:${alert.category}${steps ? `:${value}` : ''}`),
		lasting: true,
		revision: Option.some(value),
		thread: id,
		title: alert.title
	})
}

// The first change the phone was not told, which its Live Activity carries as its own alert, and the phone as it stands once Apple took it. The others stay due for the next round.
export function ridingOf(device: Registered, notices: readonly Notice[], now: DateTime.Utc) {
	const plan = Registered.plan(device, notices, now, {cooldown: Duration.zero, muted: Function.constFalse})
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

// The day's activity, from its start to a quarter of an hour after the last landing, or an hour after a cancellation was read. A day longer than ActivityKit's eight hours hands over to a second activity at a moment both can cover: the last takeoff then, or else midway, so neither runs out on a late start. Longer journeys keep alternating slots at the same cadence.

export function activeWindow(journey: Journey, now: DateTime.Utc) {
	function covers(window: ActivityWindow) {
		return DateTime.isLessThanOrEqualTo(window.start, now) && DateTime.isLessThan(now, window.end)
	}
	const start = autoStartOf(journey)
	const landed = dayEndOf(journey)
	const end = pipe(
		stepOf(journey, now).flight.live,
		Option.filter(live => live.state === 'cancelled'),
		Option.map(live => pipe(live.checkedAt, DateTime.addDuration(HOUR), DateTime.min(landed))),
		Option.getOrElse(() => landed)
	)
	if (pipe(start, DateTime.distance(end), Duration.isLessThanOrEqualTo(ACTIVITY_LIFETIME))) {
		return Array.findFirst([{end, leg: 'departure', start}] satisfies ActivityWindow[], covers)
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
		Array.map(flight => DateTime.addDuration(departureOf(flight), Duration.minutes(45))),
		Array.filter(at => DateTime.between(at, {maximum: latest, minimum: earliest})),
		Array.last,
		Option.getOrElse(() =>
			DateTime.addDuration(earliest, pipe(earliest, DateTime.distance(latest), Duration.divideUnsafe(2)))
		)
	)
	return Array.findFirst(
		[
			{end: cut, leg: 'departure', start},
			{end, leg: 'arrival', start: cut}
		] satisfies ActivityWindow[],
		covers
	)
}

// Per app: refresh the activity that covers the window, or start one with the app's push-to-start token; an ended one stays ended, and a day whose every flight is cancelled only shows its cancellation on a running one. A day's activities are kept under its first flight.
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
				item => item.bundle === target.bundle && item.flightId === id && item.leg === window.leg && holds(item, window)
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

// The activities without those that ended before a flight of their day came back at an Undo, so the day, whole again, starts afresh.
export function resumed(
	activities: readonly Activity[],
	journeys: readonly Journey[],
	returned: HashMap.HashMap<FlightId, DateTime.Utc>
) {
	if (HashMap.isEmpty(returned)) return activities
	return Array.filter(
		activities,
		activity =>
			!Array.some(
				Array.flatten(Array.filter(journeys, journey => Array.headNonEmpty(journey).id === activity.flightId)),
				flight =>
					Option.exists(Option.all({back: HashMap.get(returned, flight.id), ended: activity.endedAt}), at =>
						DateTime.isGreaterThan(at.back, at.ended)
					)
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
				Array.findFirst(journey => Array.headNonEmpty(journey).id === activity.flightId),
				Option.flatMap(journey => activeWindow(journey, now)),
				Option.exists(window => window.leg === activity.leg)
			)
	)
}

// The notification that comes with an activity the server starts; iOS shows none without one.
export function startAlert(flight: Flight, now: DateTime.Utc) {
	return {
		body: line([Option.some(routeOf(flight)), labelled(postOf(flight), gateAt(flight, now).current)]),
		title: titleOf(flight)
	}
}

// A new phase, platform, problem or five more minutes of delay comes at once; anything else may wait for the phone.
export function urgencyOf(props: ActivityProps) {
	return {
		delay: Number.round(Duration.toMinutes(props.delay) / 5, 0),
		held: props.held,
		phase: props.phase,
		posts: Array.map(props.legs, leg => Option.flatMap(leg.post, Struct.get('value'))),
		problems: Array.map(props.legs, leg => [leg.problem, Option.flatMap(leg.ahead, Struct.get('tone'))])
	}
}
