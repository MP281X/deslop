import {Array, Boolean, DateTime, Duration, Function, Number, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import type {AlertCategory} from './contract.ts'

import {feederOf} from '#connections/shared.ts'
import type {Flight, FlightList, Place, Traveller, TravelTime} from '#flights/contract.ts'
import {
	airportByOf,
	arrivalClockOf,
	afterArrival,
	cancelledOf,
	cityOf,
	daysBetween,
	departureOf,
	gateAt,
	HOUR,
	isBooked,
	labelled,
	leaveByOf,
	line,
	routeOf,
	titleOf,
	travellersLine
} from '#flights/shared.ts'
import {boardsAt, changeOf, delayOf, landingDelayOf} from '#journey/shared.ts'

// Ryanair's free check-in opens 72 hours before departure and closes 2 hours before, per its help centre in November 2026; other airlines get the common 24 hours, closing an hour before.
const RYANAIR = ['FR', 'RK']

// `directions` is the airport a notification's Directions and Uber actions lead to.
export type Alert = {body: string; title: string; category: AlertCategory; value?: string; directions?: Place}

export type AlertContext = {flights: FlightList; travel: readonly TravelTime[]}

// The day of `to` as said on the day of `from`: "today", "tomorrow" or its weekday.
function dayWord(from: DateTime.Utc, to: DateTime.Utc, timeZone: string) {
	const days = daysBetween(from, timeZone, to, timeZone)
	if (days === 0) return 'today'
	if (days === 1) return 'tomorrow'
	return DateTime.format(to, {locale: 'en-GB', timeZone, weekday: 'long'})
}

function within(now: DateTime.Utc, start: DateTime.Utc, end: DateTime.Utc) {
	return DateTime.isGreaterThanOrEqualTo(now, start) && DateTime.isLessThan(now, end)
}

// Count delay in fifteen-minute steps so a drifting estimate stays quiet.
function delayStep(delay: number) {
	return Math.floor(delay / 15) * 15
}

// The news worth a notification, each under a key sent once: check-in, the plan and when to leave by the clock, the rest as FlightAware reports it; a cancellation is the only news a cancelled flight gets, from two days out.
export function alertsOf(flight: Flight, now: DateTime.Utc, context: AlertContext): Alert[] {
	if (
		afterArrival(flight, now, HOUR) ||
		(cancelledOf(flight) && DateTime.isLessThan(now, DateTime.subtractDuration(flight.departs, Duration.hours(48))))
	) {
		return Array.empty<Alert>()
	}
	const stale = gateAt(flight, now).stale
	const title = titleOf(flight)
	if (cancelledOf(flight)) {
		return Array.of<Alert>({
			body: `${routeOf(flight)} at ${clockIn(flight.departs, flight.from.timeZone)}`,
			category: 'cancelled',
			title: `${title} is cancelled`
		})
	}
	const fresh = Option.filter(flight.live, () => !stale)
	const left = Option.exists(flight.live, report => report.state !== 'scheduled')
	// Once it left, the departure's delay is history. The landing's steps are told apart from the departure's.
	const delay = Boolean.match(left, {onFalse: () => delayOf(flight), onTrue: () => landingDelayOf(flight)})
	const delayBand = delayStep(delay)

	const ryanair = Array.contains(RYANAIR, flight.airlineCode)
	const window = {
		closes: DateTime.subtractDuration(
			flight.departs,
			Boolean.match(ryanair, {onFalse: () => HOUR, onTrue: () => Duration.hours(2)})
		),
		opens: DateTime.subtractDuration(
			flight.departs,
			Duration.hours(Boolean.match(ryanair, {onFalse: Function.constant(24), onTrue: Function.constant(72)}))
		)
	}
	// Each traveller still booked needs their own boarding pass, so one traveller's pass leaves the others reminded. A flight with no traveller named is one traveller without a pass.
	const missing = Array.match(flight.travellers, {
		onEmpty: () =>
			Array.of<Traveller>({
				boardingGroup: Option.none(),
				boardingPass: false,
				confirmation: Option.none(),
				name: Option.none(),
				seat: Option.none(),
				status: 'confirmed',
				ticket: Option.none()
			}),
		onNonEmpty: travellers => Array.filter(travellers, traveller => isBooked(traveller) && !traveller.boardingPass)
	})

	return [
		...Array.getSomes([
			Option.filter(
				Option.some<Alert>({body: routeOf(flight), category: 'diverted', title: `${title} is diverted`}),
				() => Option.exists(flight.live, report => report.state === 'diverted')
			),
			pipe(
				fresh,
				Option.filter(() => !left),
				Option.flatMap(report =>
					Option.map(
						report.departureGate,
						gate =>
							({
								body: Option.getOrElse(labelled('Changed from', report.previousGate), () =>
									line([
										Option.some(`Departs ${clockIn(departureOf(flight), flight.from.timeZone)}`),
										labelled('Terminal', report.departureTerminal)
									])
								),
								category: 'gate',
								title: `${titleOf(flight)} · Gate ${gate}`,
								value: gate
							}) satisfies Alert
					)
				)
			),
			pipe(
				fresh,
				Option.filter(() => delay >= 15),
				Option.map(
					report =>
						({
							body: line([
								Option.some(
									Boolean.match(left, {
										onFalse: () => `Now departs ${clockIn(departureOf(flight), flight.from.timeZone)}`,
										onTrue: () => `Now lands ${arrivalClockOf(flight)}`
									})
								),
								pipe(
									report.inboundDelay,
									Option.map(Duration.toMinutes),
									Option.filter(late => late >= 15 && !left),
									Option.map(late => `inbound plane ${late} min late`)
								)
							]),
							category: 'delay',
							title: Boolean.match(left, {
								onFalse: () => `${title} is ${delay} min late`,
								onTrue: () => `${title} lands ${delay} min late`
							}),
							value: Boolean.match(left, {onFalse: () => `${delayBand}`, onTrue: () => `lands ${delayBand}`})
						}) satisfies Alert
				)
			),

			pipe(
				// Boarding moves with the delay and never comes before the time the pass printed; it is called again when the delay crosses a step, replacing the earlier call.
				flight.boardingAt,
				Option.filter(() => !left),
				Option.map(() => boardsAt(flight)),
				Option.filter(
					at =>
						DateTime.isGreaterThanOrEqualTo(now, DateTime.subtractDuration(at, Duration.minutes(10))) &&
						DateTime.isLessThan(now, departureOf(flight))
				),
				Option.map(
					at =>
						({
							body: line([
								Option.orElseSome(
									labelled(
										'Gate',
										Option.flatMap(fresh, report => report.departureGate)
									),
									Function.constant('Check the gate')
								),
								labelled(
									'group',
									travellersLine(flight, traveller => traveller.boardingGroup)
								)
							]),
							category: 'boarding',
							title: `${titleOf(flight)} boards at ${clockIn(at, flight.from.timeZone)}`,
							value: `${Number.max(0, delayStep(delayOf(flight)))}`
						}) satisfies Alert
				)
			)
		]),
		...Array.match(missing, {
			onEmpty: Array.empty<Alert>,
			onNonEmpty: () => {
				const reminder = DateTime.subtractDuration(window.closes, Duration.hours(12))
				const closes = clockIn(window.closes, flight.from.timeZone)
				return Array.getSomes([
					Option.liftPredicate<Alert>(
						{
							body: `${routeOf(flight)} · Closes ${dayWord(now, window.closes, flight.from.timeZone)} at ${closes}`,
							category: 'checkin',
							title: `Check-in for ${titleOf(flight)} is open`
						},
						() => within(now, window.opens, DateTime.min(reminder, window.closes))
					),
					Option.liftPredicate<Alert>(
						{
							body: line([
								Option.some(`Check-in closes ${dayWord(now, window.closes, flight.from.timeZone)} at ${closes}`),
								labelled(
									'No boarding pass yet for',
									pipe(
										Array.getSomes(Array.map(missing, traveller => traveller.name)),
										Array.join(', '),
										Option.liftPredicate(String.isNonEmpty)
									)
								)
							]),
							category: 'closing',
							title: `Check in for ${titleOf(flight)}`
						},
						() => within(now, reminder, window.closes)
					)
				])
			}
		}),
		// The plan and leave now are for the trip from home, so a flight he connects to gets neither.
		...Option.match(feederOf(flight, context.flights), {
			onNone: () => {
				const airportBy = airportByOf(flight)
				const leaveBy = leaveByOf(flight, context.travel)
				const leave = Option.getOrElse(leaveBy, () => airportBy)
				const timeZone = flight.from.timeZone
				const city = cityOf(flight.from)
				const parts = DateTime.toParts(DateTime.makeZonedUnsafe(now, {timeZone}))
				// Between 09:00 and 21:00 on the airport's clock, through the 21:00 minute itself, where the plan may be moved.
				const minutes = parts.hour * 60 + parts.minute
				// The plan comes twelve hours before leaving, moved earlier into 09:00–21:00 on the airport's clock, never later, so it neither wakes him nor comes after he is asleep.
				const plan = DateTime.makeZonedUnsafe(DateTime.subtractDuration(leave, Duration.hours(12)), {timeZone})
				const planned = DateTime.toParts(plan)
				const evening = {hour: 21, millisecond: 0, minute: 0, second: 0}
				const plannedAt = Boolean.match(planned.hour < 9, {
					onFalse: () =>
						Boolean.match(planned.hour > 21 || (planned.hour === 21 && planned.minute > 0), {
							onFalse: () => DateTime.toUtc(plan),
							onTrue: () => DateTime.toUtc(DateTime.setParts(plan, evening))
						}),
					onTrue: () => DateTime.toUtc(pipe(plan, DateTime.subtract({days: 1}), DateTime.setParts(evening)))
				})
				return Array.getSomes([
					Option.liftPredicate<Alert>(
						{
							body: Option.match(leaveBy, {
								onNone: () =>
									`${String.capitalize(dayWord(now, airportBy, timeZone))}: airport by ${clockIn(airportBy, timeZone)} for ${city}`,
								onSome: at =>
									`${String.capitalize(dayWord(now, at, timeZone))}: leave by ${clockIn(at, timeZone)} for ${city}, airport by ${clockIn(airportBy, timeZone)}`
							}),
							category: 'plan',
							title: `${titleOf(flight)} · ${routeOf(flight)}`
						},
						// A plan missed in the night, as after a restart, waits for 09:00, and is dropped once leave now is due.
						() =>
							within(now, plannedAt, DateTime.subtractDuration(leave, Duration.minutes(15))) &&
							minutes >= 9 * 60 &&
							minutes <= 21 * 60
					),
					pipe(
						leaveBy,
						Option.filter(at => within(now, DateTime.subtractDuration(at, Duration.minutes(15)), airportBy)),
						Option.map<DateTime.Utc, Alert>(at => ({
							body: `Leave by ${clockIn(at, timeZone)}, airport by ${clockIn(airportBy, timeZone)} · ${titleOf(flight)} departs ${clockIn(departureOf(flight), timeZone)}`,
							category: 'leave',
							directions: flight.from,
							title: `Leave now for ${city}`
						}))
					)
				])
			},
			onSome: Array.empty<Alert>
		}),
		...Option.toArray(
			pipe(
				feederOf(flight, context.flights),
				Option.filter(
					// A diverted flight lands elsewhere, so it gives no time to change; one that arrived leaves nothing to warn of.
					feeder =>
						(Option.isSome(feeder.live) || Option.isSome(flight.live)) &&
						DateTime.isLessThan(now, departureOf(flight)) &&
						!Option.exists(feeder.live, live => live.state === 'arrived')
				),
				Option.flatMap(feeder =>
					Option.flatMap(changeOf(feeder, flight), time => {
						const change = Number.round(Duration.toMinutes(time.now), 0)
						const booked = Duration.toMinutes(time.booked)
						return Option.liftPredicate<Alert>(
							{
								body: line([
									Option.some(`${titleOf(feeder)} lands ${arrivalClockOf(feeder)}`),
									Option.some(`${titleOf(flight)} departs ${clockIn(departureOf(flight), flight.from.timeZone)}`),
									labelled('Gate', gateAt(flight, now).current)
								]),
								category: 'connection',
								title: Boolean.match(change > 0, {
									onFalse: () => `${titleOf(flight)} may leave before ${titleOf(feeder)} lands`,
									onTrue: () => `${change} min to change for ${titleOf(flight)}`
								}),
								value: `${Math.floor(change / 15) * 15}`
							},
							() => change < 60 || change <= booked - 15
						)
					})
				)
			)
		)
	]
}
