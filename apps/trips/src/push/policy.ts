import {Array, DateTime, Duration, Function, Number, Option, String, Struct, pipe} from 'effect'

import {clockIn, spanOf} from '@deslop/components/format'

import type {AlertCategory} from './contract.ts'

import {stepIn} from '#connections/shared.ts'
import {
	CHECK_CONNECTION,
	boardsAt,
	delayOf,
	divertedOf,
	landingDelayOf,
	stillBoardable,
	timelineOf
} from '#journey/shared.ts'
import type {Ride, RideList} from '#rides/contract.ts'
import {
	afterArrival,
	arrivalClockOf,
	arrivalOf,
	cancelledOf,
	departureOf,
	gateAt,
	isBooked,
	labelled,
	landed,
	line,
	postOf,
	reported,
	routeOf,
	titleOf
} from '#rides/shared.ts'

export type Alert = {body: string; category: AlertCategory; title: string; value: Option.Option<string>}

export type AlertContext = {rides: RideList}

// A departure delay is told in five-minute steps from three hours before leaving; a train that left tells its arrival in fifteen-minute steps, and boarding is called again only on those, so a drifting estimate stays quiet.
const DELAY = {from: Duration.hours(3), late: 15, step: 5} as const

function delayBandOf(delay: number, step: number) {
	return Math.floor(delay / step) * step
}

function delayDue(ride: Ride, now: DateTime.Utc, options: {readonly left: boolean}) {
	if (!options.left) return DateTime.isGreaterThanOrEqualTo(now, DateTime.subtractDuration(ride.departs, DELAY.from))
	return ride.mode === 'train' && !divertedOf(ride) && !landed(ride) && DateTime.isLessThan(now, arrivalOf(ride))
}

// The news worth a notification, each under a key sent once: disruptions, boarding, the gate or platform, the departure delay of any leg, a moving train's arrival delay, and tight or missed connections from the shared journey timeline; a cancellation is the only news a cancelled leg gets.
export function alertsOf(ride: Ride, now: DateTime.Utc, context: AlertContext) {
	if (!isBooked(ride.reservation) || afterArrival(ride, now)) return Array.empty<Alert>()
	const title = titleOf(ride)
	if (cancelledOf(ride)) {
		return Array.of<Alert>({
			body: `${routeOf(ride)} at ${clockIn(ride.departs, ride.from.timeZone)}`,
			category: 'cancelled',
			title: `${title} is cancelled`,
			// A replacement service can keep the old ride id, but has its own departure.
			value: Option.some(DateTime.formatIso(ride.departs))
		})
	}
	const step = Option.getOrElse(stepIn(ride, context.rides, now), () => timelineOf([ride], now).active)
	const missed = step.phase === 'missed'
	const fresh = reported(ride, now)
	const gate = gateAt(ride, now)
	const left = !stillBoardable(ride, now) && Option.exists(ride.live, report => report.state !== 'scheduled')
	// Once it left, the departure's delay is history. The landing's steps are told apart from the departure's.
	const delay = left ? landingDelayOf(ride) : delayOf(ride)
	const bandStep = left ? DELAY.late : DELAY.step
	const delayBand = delayBandOf(delay, bandStep)
	const told = delayDue(ride, now, {left})

	return [
		...Array.getSomes([
			Option.filter(
				Option.some<Alert>({
					body: routeOf(ride),
					category: 'diverted',
					title: `${title} is diverted`,
					value: Option.none()
				}),
				() => divertedOf(ride)
			),
			pipe(
				gate.current,
				Option.filter(() => !left && !missed && ride.mode !== 'bus'),
				Option.map(
					platform =>
						({
							body: line([
								Option.some(`Departs ${clockIn(departureOf(ride), ride.from.timeZone)}`),
								labelled('Terminal', Option.flatMap(fresh, Struct.get('departureTerminal')))
							]),
							category: 'gate',
							// A change names the gate or platform it moved from: "Platform 7 → 12".
							title: `${titleOf(ride)} · ${postOf(ride)} ${Option.match(gate.previous, {
								onNone: () => platform,
								onSome: previous => `${previous} → ${platform}`
							})}`,
							value: Option.some(platform)
						}) satisfies Alert
				)
			),
			pipe(
				fresh,
				Option.filter(() => !missed && told && delay >= bandStep),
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
				Option.filter(() => !left && !missed),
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
									labelled(postOf(ride), gate.current),
									() => `Check the ${String.toLowerCase(postOf(ride))}`
								),
								labelled('group', ride.reservation.boardingGroup)
							]),
							category: 'boarding',
							title: `${titleOf(ride)} boards at ${clockIn(at, ride.from.timeZone)}`,
							value: Option.some(`${Number.max(0, delayBandOf(delayOf(ride), DELAY.late))}`)
						}) satisfies Alert
				)
			)
		]),
		...Option.toArray(
			pipe(
				step.incoming,
				Option.filter(
					// A diverted flight already fired its own alert. A tight connection only warns before landing and departure; a missed connection warns until arrival.
					change =>
						!divertedOf(change.feeder) &&
						(Option.isSome(change.feeder.live) || Option.isSome(ride.live)) &&
						(change.status === 'missed'
							? DateTime.isLessThan(now, arrivalOf(ride))
							: change.status === 'tight' && DateTime.isLessThan(now, departureOf(ride)) && !landed(change.feeder))
				),
				Option.map(change => {
					const verb = change.feeder.mode === 'flight' ? 'lands' : 'arrives'
					const minutes = Option.match(change.duration, {
						onNone: Function.constant(0),
						onSome: gap => Number.round(Duration.toMinutes(gap), 0)
					})
					const isMissed = change.status === 'missed' || minutes <= 0
					return {
						body: line([
							Option.some(`${titleOf(change.feeder)} ${verb} ${arrivalClockOf(change.feeder)}`),
							Option.some(`${titleOf(ride)} departs ${clockIn(departureOf(ride), ride.from.timeZone)}`),
							labelled(postOf(ride), gate.current)
						]),
						category: 'connection',
						title: isMissed
							? `${CHECK_CONNECTION} for ${titleOf(ride)}`
							: `${spanOf(Duration.minutes(minutes))} to change for ${titleOf(ride)}`,
						// A missed connection is news even after a warning for the same quarter hour.
						value: Option.some(isMissed ? 'missed' : `${Math.floor(minutes / 15) * 15}`)
					} satisfies Alert
				})
			)
		)
	]
}
