import {Array, Boolean, DateTime, Duration, Number, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import type {AlertCategory} from './contract.ts'

import {feederOf} from '#connections/shared.ts'
import type {Flight, FlightList, TravelTime} from '#flights/contract.ts'
import {
	afterArrival,
	arrivalClockOf,
	cancelledOf,
	departureOf,
	gateAt,
	HOUR,
	labelled,
	line,
	postOf,
	routeOf,
	titleOf,
	travellersLine
} from '#flights/shared.ts'
import {boardsAt, changeOf, delayOf, landingDelayOf} from '#journey/shared.ts'

export type Alert = {body: string; title: string; category: AlertCategory; value?: string}

export type AlertContext = {flights: FlightList; travel: readonly TravelTime[]}

// Count delay in fifteen-minute steps so a drifting estimate stays quiet.
function delayStep(delay: number) {
	return Math.floor(delay / 15) * 15
}

// The news worth a notification, each under a key sent once: disruptions, boarding, and a train's platform and delay, as the provider reports them; a cancellation is the only news a cancelled leg gets, from two days out.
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
	const train = flight.mode === 'train'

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
								title: `${titleOf(flight)} · ${postOf(flight)} ${gate}`,
								value: gate
							}) satisfies Alert
					)
				)
			),
			pipe(
				fresh,
				Option.filter(() => train && delay >= 15),
				Option.map(
					() =>
						({
							body: Boolean.match(left, {
								onFalse: () => `Now departs ${clockIn(departureOf(flight), flight.from.timeZone)}`,
								onTrue: () => `Now arrives ${arrivalClockOf(flight)}`
							}),
							category: 'delay',
							title: Boolean.match(left, {
								onFalse: () => `${title} is ${delay} min late`,
								onTrue: () => `${title} arrives ${delay} min late`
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
										postOf(flight),
										Option.flatMap(fresh, report => report.departureGate)
									),
									() => `Check the ${String.toLowerCase(postOf(flight))}`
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
									labelled(postOf(flight), gateAt(flight, now).current)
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
