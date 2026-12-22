import {
	Array,
	DateTime,
	Duration,
	Function,
	HashMap,
	Number,
	Option,
	Redacted,
	Result,
	String,
	Struct,
	pipe
} from 'effect'

import {ShowAction} from '#activities/contract.ts'
import type {Activity, ActivityProps, ActivityLeg} from '#activities/contract.ts'
import {dayEndOf} from '#day/shared.ts'
import type {Flight, FlightId} from '#flights/contract.ts'
import {cancelledOf, departureOf, gateAt, HOUR, labelled, line, postOf, routeOf, titleOf} from '#flights/shared.ts'
import {autoStartOf, stepOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import type {AlertCategory, AlertDelivery, Device, SentAlert} from '#push/contract.ts'
import type {Alert} from '#push/policy.ts'

// ActivityKit ends a Live Activity after eight hours; half an hour stays in reserve for delays.
const ACTIVITY_LIFETIME = Duration.hours(7.5)

// What a running Live Activity tells as its own alert, in place of a notification.
export const ACTIVITY_CATEGORIES: readonly AlertCategory[] = [
	'cancelled',
	'diverted',
	'gate',
	'delay',
	'boarding',
	'connection'
]

export type Span = {end: DateTime.Utc; start: DateTime.Utc}

// An activity covers the window while ActivityKit keeps it alive, unless it ended before the window began.
export function holds(activity: Activity, window: Span) {
	if (pipe(activity.startedAt, DateTime.addDuration(ACTIVITY_LIFETIME), DateTime.isLessThan(window.end))) return false
	return Option.match(activity.endedAt, {
		onNone: Function.constTrue,
		onSome: ended => DateTime.isGreaterThanOrEqualTo(ended, window.start)
	})
}

// A delay and a connection count down in steps, each told once, however the estimate drifts back.
function stepped(alert: Alert) {
	return alert.category === 'delay' || alert.category === 'connection'
}

// A gate is a value each phone must end on, so it is reconciled per device, never skipped for a flight-wide record; the other categories are once per flight.
export function perDevice(alert: Alert) {
	return Option.isSome(alert.value) && !stepped(alert)
}

// `sent` holds the keys sent for the flight, oldest first.
export function announced(sent: readonly (SentAlert | AlertDelivery)[], alert: Alert) {
	if (Option.isNone(alert.value) || stepped(alert)) {
		return Array.some(
			sent,
			found => found.category === alert.category && Option.makeEquivalence(String.Equivalence)(found.value, alert.value)
		)
	}
	return pipe(
		sent,
		Array.findLast(found => found.category === alert.category),
		Option.exists(found => Option.makeEquivalence(String.Equivalence)(found.value, alert.value))
	)
}

// Retry only devices without a terminal answer for this alert; one phone's acceptance says nothing about another.
export function unannouncedDevices(devices: readonly Device[], deliveries: readonly AlertDelivery[], alert: Alert) {
	return Array.filter(
		devices,
		device =>
			!announced(
				Array.filter(deliveries, delivery => Redacted.value(delivery.token) === Redacted.value(device.token)),
				alert
			)
	)
}

// Use push-to-start registrations for receipts. An Activity needs no notification permission.
export function activityPhones(devices: readonly Device[], activity: {bundle: string; phone: Activity['phone']}) {
	return Array.filter(
		devices,
		device => device.kind === 'start' && device.bundle === activity.bundle && device.phone === activity.phone
	)
}

// A change rides only the Activity on its registered phone.
export function ridingAlerts(
	alerts: readonly Alert[],
	sent: readonly SentAlert[],
	deliveries: readonly AlertDelivery[],
	devices: readonly Device[],
	activity: {bundle: string; phone: Activity['phone']}
) {
	const phones = activityPhones(devices, activity)
	return Array.filter(
		alerts,
		alert =>
			Array.contains(ACTIVITY_CATEGORIES, alert.category) &&
			(perDevice(alert) || !announced(sent, alert)) &&
			Array.isReadonlyArrayNonEmpty(unannouncedDevices(phones, deliveries, alert))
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
	devices: readonly Device[],
	activities: readonly Activity[],
	journey: Journey,
	window: Span & {leg: ActivityLeg}
) {
	const id = Array.headNonEmpty(journey).id
	const starters = Array.filter(devices, device => device.kind === 'start' && !Array.every(journey, cancelledOf))
	const covering = Array.filter(
		activities,
		item =>
			item.flightId === id &&
			item.leg === window.leg &&
			holds(item, window) &&
			Array.some(devices, device => device.phone === item.phone && device.bundle === item.bundle)
	)
	const startersByBundle = Array.groupBy(starters, Struct.get('bundle'))
	const coveringByBundle = Array.groupBy(covering, Struct.get('bundle'))
	return Array.filterMap(
		Array.dedupe([...Array.map(starters, Struct.get('bundle')), ...Array.map(covering, Struct.get('bundle'))]),
		bundle =>
			Option.match(Array.head(coveringByBundle[bundle] ?? []), {
				onNone: () =>
					Option.match(Array.head(startersByBundle[bundle] ?? []), {
						onNone: () => Result.failVoid,
						onSome: target => Result.succeed<ShowAction>(ShowAction.cases.launch.make({target}))
					}),
				onSome: target => {
					if (Option.isSome(target.endedAt)) return Result.failVoid
					return Result.succeed<ShowAction>(ShowAction.cases.refresh.make({target}))
				}
			})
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
