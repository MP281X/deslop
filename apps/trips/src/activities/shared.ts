import {Array, Boolean, DateTime, Duration, Function, Option, String, pipe} from 'effect'

import {clockIn} from '@deslop/runtime/shared/format'

import type {ActivityProps} from './contract.ts'

import type {Flight, TravelTime} from '#flights/contract.ts'
import {
	airportByOf,
	arrivalOf,
	arrivalClockOf,
	cancelledOf,
	cityOf,
	departureOf,
	isBooked,
	labelled,
	leaveByOf,
	line,
	routeOf,
	titleOf,
	travelTo,
	travellersLine
} from '#flights/shared.ts'
import {boardsAt, changeOf, delayOf, spanLabel} from '#journey/shared.ts'
import type {Journey, Step} from '#journey/shared.ts'

// Who flies and where they sit, by first name when known: "Matteo 14C · 14D".
function seatsLine(flight: Flight) {
	const seats = pipe(
		flight.travellers,
		Array.filter(isBooked),
		Array.map(traveller => Option.map(traveller.seat, seat => ({name: traveller.name, seat}))),
		Array.getSomes
	)
	if (Array.some(seats, found => Option.isSome(found.name))) {
		return pipe(
			seats,
			Array.map(found =>
				Option.match(found.name, {
					onNone: () => found.seat,
					onSome: name => `${Array.headNonEmpty(String.split(name, ' '))} ${found.seat}`
				})
			),
			Array.join(' · '),
			Option.some
		)
	}
	return pipe(
		seats,
		Array.map(found => found.seat),
		Array.dedupe,
		Array.join(', '),
		Option.liftPredicate(String.isNonEmpty),
		value => labelled('Seats', value)
	)
}

const QUIET = {gate: Option.none(), noteWas: Option.none(), pending: false, untilValue: '', was: Option.none()}

function departsNote(flight: Flight) {
	const late = delayOf(flight) >= 5
	return {
		note: `Departs ${clockIn(departureOf(flight), flight.from.timeZone)}`,
		noteTone: Boolean.match(late, {
			onFalse: Function.constant('plain' as const),
			onTrue: Function.constant('warn' as const)
		}),
		noteWas: Option.liftPredicate(clockIn(flight.departs, flight.from.timeZone), () => late)
	}
}

// The same step is worded for the board and pass as for the Live Activity.
export function flightWords(journey: Journey, current: Step, travel: readonly TravelTime[]) {
	// An old answer says when it was read, so it never reads as the current gate; on the way to the airport a delay leads, after it a tight change.
	const problem = Boolean.match(
		current.phase === 'landed' || current.phase === 'cancelled' || current.phase === 'diverted',
		{
			onFalse: () => {
				// A delay of a quarter of an hour or more, with its cause when the plane flying in is as late.
				const delay = Option.filter(
					pipe(
						current.flight.live,
						Option.flatMap(live => live.inboundDelay),
						Option.map(Duration.toMinutes),
						Option.filter(late => late >= 15),
						Option.match({
							onNone: () => `${delayOf(current.flight)} min late`,
							onSome: late => `${delayOf(current.flight)} min late: the plane flying in is ${late} min late`
						}),
						Option.liftPredicate(() => delayOf(current.flight) >= 15 && Option.isSome(current.flight.live))
					),
					() => current.phase === 'leave' || current.phase === 'airport'
				)
				return pipe(
					current.gate.checkedAt,
					Option.filter(() => current.gate.stale),
					Option.map(checkedAt => `Updated ${clockIn(checkedAt, current.flight.from.timeZone)}`),
					Option.orElse(() => delay),
					Option.orElse(() =>
						pipe(
							// The change to the next flight while it is tight, in words: "1h 15m to change in London".
							Option.all({feeder: Array.get(journey, current.index), next: Array.get(journey, current.index + 1)}),
							Option.filter(found => !cancelledOf(found.next)),
							Option.flatMap(found =>
								pipe(
									changeOf(found.feeder, found.next),
									Option.filter(change => change.tight),
									Option.map(change => {
										if (Duration.isLessThanOrEqualTo(change.now, Duration.zero)) {
											return `${titleOf(found.next)} may leave before ${titleOf(found.feeder)} lands`
										}
										return `${spanLabel(change.now)} to change in ${cityOf(found.feeder.to)}`
									})
								)
							)
						)
					)
				)
			},
			onTrue: Option.none<string>
		}
	)
	const common = {
		deadline: current.deadline,
		delay: Duration.minutes(delayOf(current.flight)),
		phase: current.phase,
		problem,
		segment: current.segment,
		segmentSince: current.segmentSince,
		segmentUntil: current.segmentUntil,
		since: current.since,
		tone: Boolean.match(current.phase === 'cancelled' || current.phase === 'diverted', {
			onFalse: () =>
				Boolean.match(Option.isSome(problem), {
					onFalse: Function.constant('plain' as const),
					onTrue: Function.constant('warn' as const)
				}),
			onTrue: Function.constant('bad' as const)
		})
	}
	if (current.phase === 'leave' || current.phase === 'airport') {
		const leave = current.phase === 'leave'

		return {
			...QUIET,
			...common,
			...departsNote(current.flight),
			label: Boolean.match(leave, {onFalse: Function.constant('Airport by'), onTrue: Function.constant('Leave by')}),
			small: `${titleOf(current.flight)} · ${routeOf(current.flight)}`,
			symbol: 'car.fill' as const,
			until: 'Time left',
			value: clockIn(
				pipe(
					leaveByOf(current.flight, travel),
					Option.filter(() => leave),
					Option.getOrElse(() => airportByOf(current.flight))
				),
				current.flight.from.timeZone
			)
		}
	}
	if (current.phase === 'gate') {
		const flight = current.flight
		const connection = current.index > 0
		const seats = travellersLine(flight, traveller => traveller.seat)
		return {
			...QUIET,
			...common,
			...departsNote(flight),
			gate: current.gate.current,
			label: Boolean.match(connection, {
				onFalse: Function.constant('Gate'),
				onTrue: () => `Gate for ${titleOf(flight)}`
			}),
			pending: Option.isNone(current.gate.current),
			small: line([
				Option.some(Boolean.match(connection, {onFalse: () => titleOf(flight), onTrue: () => routeOf(flight)})),
				seats
			]),
			symbol: 'airplane.departure' as const,
			until: `Boards ${clockIn(boardsAt(flight), flight.from.timeZone)}`,
			value: Option.getOrElse(current.gate.current, Function.constant('Not yet')),
			was: current.gate.previous
		}
	}
	if (current.phase === 'boarding') {
		return {
			...QUIET,
			...common,
			gate: current.gate.current,
			label: Option.match(current.gate.current, {
				onNone: Function.constant('Boarding'),
				onSome: Function.constant('Boarding at gate')
			}),
			note: `Lands ${arrivalClockOf(current.flight)}`,
			noteTone: 'plain' as const,
			small: line([Option.some(titleOf(current.flight)), seatsLine(current.flight)]),
			symbol: 'airplane.departure' as const,
			until: `Departs ${clockIn(departureOf(current.flight), current.flight.from.timeZone)}`,
			value: Option.getOrElse(current.gate.current, Function.constant('Now')),
			was: current.gate.previous
		}
	}
	// Away from the gate, waiting to take off: when it left, and when it lands.
	if (current.phase === 'taxiing') {
		return {
			...QUIET,
			...common,
			label: 'Left the gate at',
			note: '',
			noteTone: 'plain' as const,
			small: line([Option.some(titleOf(current.flight)), seatsLine(current.flight)]),
			symbol: 'airplane.departure' as const,
			until: 'Lands',
			untilValue: arrivalClockOf(current.flight),
			value: clockIn(departureOf(current.flight), current.flight.from.timeZone)
		}
	}
	if (current.phase === 'airborne') {
		const next = Array.get(journey, current.index + 1)

		const flight = current.flight
		return {
			...QUIET,
			...common,
			label: `Lands in ${cityOf(flight.to)}`,
			note: Option.match(next, {
				onNone: () => `Departed ${clockIn(departureOf(flight), flight.from.timeZone)}`,
				onSome: found => `${titleOf(found)} at ${clockIn(departureOf(found), found.from.timeZone)}`
			}),
			noteTone: 'plain' as const,
			small: Boolean.match(
				DateTime.zonedOffset(DateTime.makeZonedUnsafe(arrivalOf(flight), {timeZone: flight.from.timeZone})) !==
					DateTime.zonedOffset(DateTime.makeZonedUnsafe(arrivalOf(flight), {timeZone: flight.to.timeZone})),
				{
					onFalse: () => `${titleOf(flight)} · ${routeOf(flight)}`,
					onTrue: () => `${titleOf(flight)} · ${cityOf(flight.to)} time`
				}
			),
			symbol: 'airplane' as const,
			until: Option.match(current.deadline, {
				onNone: Function.constant('Estimate passed'),
				onSome: Function.constant('Time left')
			}),
			value: arrivalClockOf(flight)
		}
	}
	if (current.phase === 'landed') {
		return {
			...QUIET,
			...common,
			label: 'Landed in',
			note: '',
			noteTone: 'plain' as const,
			small: `${titleOf(current.flight)} · ${routeOf(current.flight)}`,
			symbol: 'airplane.arrival' as const,
			until: 'At',
			untilValue: arrivalClockOf(current.flight),
			value: cityOf(current.flight.to)
		}
	}
	{
		const cancelled = current.phase === 'cancelled'

		return {
			...QUIET,
			...common,
			label: titleOf(current.flight),
			note: '',
			noteTone: 'plain' as const,
			small: routeOf(current.flight),
			symbol: 'exclamationmark.triangle.fill' as const,
			until: Boolean.match(cancelled, {
				onFalse: Function.constant('Was to land'),
				onTrue: Function.constant('Was to depart')
			}),
			untilValue: Boolean.match(cancelled, {
				onFalse: () => clockIn(current.flight.arrives, current.flight.to.timeZone),
				onTrue: () => clockIn(current.flight.departs, current.flight.from.timeZone)
			}),
			value: Boolean.match(cancelled, {onFalse: Function.constant('Diverted'), onTrue: Function.constant('Cancelled')})
		}
	}
}

export function islandOf(flight: Flight, props: ActivityProps, travel: readonly TravelTime[]) {
	const boards = clockIn(boardsAt(flight), flight.from.timeZone)
	if (props.phase === 'leave' || props.phase === 'airport') {
		const airport = Option.getOrElse(flight.from.code, () => flight.from.name)
		const heading = Boolean.match(props.phase === 'leave', {
			onFalse: () => `${airport} by`,
			onTrue: () => `Leave for ${airport} by`
		})
		return {
			...Option.match(travelTo(flight, travel), {
				onNone: () => ({}),
				onSome: time => ({detail: `${spanLabel(time)} by car`})
			}),
			footer: `${titleOf(flight)} · boards ${boards}`,
			title: `${heading} ${props.value}`,
			value: props.value,
			warning: false
		}
	}
	if (props.phase !== 'gate' && props.phase !== 'boarding') return undefined

	const changed = Option.filter(props.gate, () => Option.isSome(props.was))
	const route = Option.all({from: flight.from.code, to: flight.to.code})
	const seats = labelled(
		'seat',
		travellersLine(flight, traveller => traveller.seat)
	)
	return {
		detail: `Boards ${boards}`,
		footer: line([Option.filter(labelled('Gate', props.gate), () => Option.isNone(changed)), seats]),
		title: Option.match(changed, {
			onNone: () => line([Option.some(titleOf(flight)), Option.map(route, place => `${place.from} → ${place.to}`)]),
			onSome: moved => `Gate changed to ${moved}`
		}),
		value: Option.getOrElse(props.gate, () => boards),
		warning: Option.isSome(changed)
	}
}
