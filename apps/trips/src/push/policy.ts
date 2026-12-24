import {Array, DateTime, Duration, Number, Option, String, Struct, pipe} from 'effect'

import {clockIn, spanOf} from '@deslop/components/format'

import type {AlertCategory} from './contract.ts'

import {feederOf} from '#connections/shared.ts'
import {boardsAt, changeOf, delayOf, divertedOf, landingDelayOf} from '#journey/shared.ts'
import type {Ride, RideList} from '#rides/contract.ts'
import {
	afterArrival,
	arrivalClockOf,
	cancelledOf,
	departureOf,
	gateAt,
	labelled,
	line,
	postOf,
	routeOf,
	titleOf
} from '#rides/shared.ts'

export type Alert = {body: string; category: AlertCategory; title: string; value: Option.Option<string>}

export type AlertContext = {rides: RideList}

// A departure delay is told in five-minute steps from three hours before leaving; a train that left tells its arrival in fifteen-minute steps, and boarding is called again only on those, so a drifting estimate stays quiet.
const DELAY = {from: Duration.hours(3), late: 15, step: 5} as const

function stepOf(delay: number, step: number) {
	return Math.floor(delay / step) * step
}

// The news worth a notification, each under a key sent once: disruptions, boarding, the gate or platform, the departure delay of any leg and a moving train's arrival delay, as the provider reports them; a cancellation is the only news a cancelled leg gets, from two days out.
export function alertsOf(ride: Ride, now: DateTime.Utc, context: AlertContext): Alert[] {
	if (
		afterArrival(ride, now) ||
		(cancelledOf(ride) && DateTime.isLessThan(now, DateTime.subtractDuration(ride.departs, Duration.hours(48))))
	) {
		return Array.empty<Alert>()
	}
	const stale = gateAt(ride, now).stale
	const title = titleOf(ride)
	if (cancelledOf(ride)) {
		return Array.of<Alert>({
			body: `${routeOf(ride)} at ${clockIn(ride.departs, ride.from.timeZone)}`,
			category: 'cancelled',
			title: `${title} is cancelled`,
			value: Option.none()
		})
	}
	const fresh = Option.filter(ride.live, () => !stale)
	const diverted = divertedOf(ride)
	// A train that drops a stop says so before it leaves, and can still be boarded.
	const left = diverted
		? DateTime.isGreaterThanOrEqualTo(now, departureOf(ride))
		: Option.exists(ride.live, report => report.state !== 'scheduled')
	// Once it left, the departure's delay is history. The landing's steps are told apart from the departure's.
	const delay = left ? landingDelayOf(ride) : delayOf(ride)
	const step = left ? DELAY.late : DELAY.step
	const delayBand = stepOf(delay, step)
	const told = left
		? ride.mode === 'train' && !diverted
		: DateTime.isGreaterThanOrEqualTo(now, DateTime.subtractDuration(ride.departs, DELAY.from))

	return [
		...Array.getSomes([
			Option.filter(
				Option.some<Alert>({
					body: routeOf(ride),
					category: 'diverted',
					title: `${title} is diverted`,
					value: Option.none()
				}),
				() => diverted
			),
			pipe(
				fresh,
				Option.filter(() => !left),
				Option.flatMap(report =>
					Option.map(
						report.departureGate,
						gate =>
							({
								body: line([
									Option.some(`Departs ${clockIn(departureOf(ride), ride.from.timeZone)}`),
									labelled('Terminal', report.departureTerminal)
								]),
								category: 'gate',
								// A change names the gate or platform it moved from: "Platform 7 → 12".
								title: `${titleOf(ride)} · ${postOf(ride)} ${Option.match(report.previousGate, {
									onNone: () => gate,
									onSome: previous => `${previous} → ${gate}`
								})}`,
								value: Option.some(gate)
							}) satisfies Alert
					)
				)
			),
			pipe(
				fresh,
				Option.filter(() => told && delay >= step),
				Option.map(
					() =>
						({
							body: left
								? `Now arrives ${arrivalClockOf(ride)}`
								: `Now departs ${clockIn(departureOf(ride), ride.from.timeZone)}`,
							category: 'delay',
							title: left
								? `${title} arrives ${spanOf(Duration.minutes(delay))} late`
								: `${title} is ${spanOf(Duration.minutes(delay))} late`,
							value: Option.some(left ? `lands ${delayBand}` : `${delayBand}`)
						}) satisfies Alert
				)
			),

			pipe(
				// Boarding moves with the delay and never comes before the time the pass printed; it is called again when the delay crosses a step, replacing the earlier call.
				ride.boardingAt,
				Option.filter(() => !left),
				Option.map(() => boardsAt(ride)),
				Option.filter(
					at =>
						DateTime.isGreaterThanOrEqualTo(now, DateTime.subtractDuration(at, Duration.minutes(10))) &&
						DateTime.isLessThan(now, departureOf(ride))
				),
				Option.map(
					at =>
						({
							body: line([
								Option.orElseSome(
									labelled(postOf(ride), Option.flatMap(fresh, Struct.get('departureGate'))),
									() => `Check the ${String.toLowerCase(postOf(ride))}`
								),
								labelled('group', ride.reservation.boardingGroup)
							]),
							category: 'boarding',
							title: `${titleOf(ride)} boards at ${clockIn(at, ride.from.timeZone)}`,
							value: Option.some(`${Number.max(0, stepOf(delayOf(ride), DELAY.late))}`)
						}) satisfies Alert
				)
			)
		]),
		...Option.toArray(
			pipe(
				feederOf(ride, context.rides),
				Option.filter(
					// A diverted flight lands elsewhere, so it gives no time to change; one that arrived leaves nothing to warn of.
					feeder =>
						(Option.isSome(feeder.live) || Option.isSome(ride.live)) &&
						DateTime.isLessThan(now, departureOf(ride)) &&
						!Option.exists(feeder.live, live => live.state === 'arrived')
				),
				Option.flatMap(feeder =>
					Option.flatMap(changeOf(feeder, ride), time => {
						const verb = feeder.mode === 'flight' ? 'lands' : 'arrives'
						const change = Number.round(Duration.toMinutes(time.now), 0)
						return Option.liftPredicate<Alert>(
							{
								body: line([
									Option.some(`${titleOf(feeder)} ${verb} ${arrivalClockOf(feeder)}`),
									Option.some(`${titleOf(ride)} departs ${clockIn(departureOf(ride), ride.from.timeZone)}`),
									labelled(postOf(ride), gateAt(ride, now).current)
								]),
								category: 'connection',
								title:
									change > 0
										? `${spanOf(Duration.minutes(change))} to change for ${titleOf(ride)}`
										: `${titleOf(ride)} may leave before ${titleOf(feeder)} ${verb}`,
								// A missed connection is news even after a warning for the same quarter hour.
								value: Option.some(change > 0 ? `${Math.floor(change / 15) * 15}` : 'missed')
							},
							() => time.tight
						)
					})
				)
			)
		)
	]
}
