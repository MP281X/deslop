import {Array, DateTime, Option, Order, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'

import {legOf} from './shared.ts'
import type {UpdateOptions} from './shared.ts'

import {journeyOf, journeysOf, pastOf} from '#connections/shared.ts'
import {legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import type {RideId, RideList} from '#rides/contract.ts'
import {afterArrival, byDeparture} from '#rides/shared.ts'

export type TripDay = ReturnType<typeof daySection>

// One travel day (trip): the leg it is at and all legs in order.
function daySection(day: Journey, now: DateTime.Utc, options: UpdateOptions & {readonly coming: boolean}) {
	const legs = Array.map(day, (_ride, index) => legOf(day, index, now, options))
	return {
		active: (day[legIndexOf(day, now)] ?? Array.headNonEmpty(day)).id,
		coming: options.coming,
		id: Array.headNonEmpty(day).id,
		journey: day,
		legs
	}
}

const BY_DAY = Order.mapInput(byDeparture, (day: TripDay) => Array.headNonEmpty(day.journey))

export type Itinerary = ReturnType<typeof itinerary>

// Every travel day whole, in the order it is travelled.
export function itinerary(
	rides: RideList,
	now: DateTime.Utc,
	options: UpdateOptions & {readonly target?: Option.Option<RideId>} = {}
) {
	const upcoming = pipe(
		journeysOf(rides),
		Array.filter(day => Array.some(day, ride => !afterArrival(ride, now))),
		Array.map(day => daySection(day, now, {...options, coming: true}))
	)
	const past = Array.map(pastOf(rides, now), day => daySection(day, now, {...options, coming: false}))
	const listed = Array.sort([...past, ...upcoming], BY_DAY)
	const selected = pipe(
		options.target ?? Option.none<RideId>(),
		Option.flatMap(id => journeyOf(rides, id)),
		Option.map(journey =>
			pipe(
				listed,
				Array.findFirst(day => day.id === Array.headNonEmpty(journey).id),
				Option.getOrElse(() => daySection(journey, now, {...options, coming: false}))
			)
		)
	)
	// A link can name a trip too old to be listed; it goes before the rest.
	const old = Option.filter(selected, day => !Array.contains(listed, day))
	return {
		// The days to come, soonest first, and the ones travelled, newest first.
		ahead: upcoming,
		behind: [...Array.reverse(past), ...Option.toArray(old)],
		days: [...Option.toArray(old), ...listed],
		// The trip Trips opens on: the first with a leg still to arrive, else the last one travelled.
		next: pipe(
			upcoming,
			Array.findFirst(day => Array.some(day.legs, leg => !leg.past)),
			// A trip that just arrived still leads for its hour.
			Option.orElse(() => Array.head(upcoming)),
			Option.orElse(() => Array.last(past))
		),
		// The oldest report among the trains whose next one is late.
		notice: pipe(
			upcoming,
			Array.flatMap(day => Array.getSomes(Array.map(day.legs, Struct.get('overdue')))),
			Option.liftPredicate(Array.isArrayNonEmpty),
			Option.map(Array.min(DateTime.Order)),
			Option.map(at => `No updates since ${inZone(at, 'minute')}`)
		),
		// Only a chosen train opens its day: the clock never picks one under the person.
		selected
	}
}

// Whether a ride stands with the trips travelled.
export function travelled(board: Itinerary, id: RideId) {
	return Array.some(board.behind, day => Array.some(day.legs, leg => leg.id === id))
}

// The ride of the next trip that stands large. One that will not run gives way to a ride that does and leaves before it would have arrived, taken in its place. With none to come, the last one travelled.
export function nextRide(board: Itinerary) {
	return Option.flatMap(board.next, trip => {
		const leg = Array.findFirst(trip.legs, found => found.id === trip.active)
		return pipe(
			leg,
			Option.filter(found => Option.isSome(found.failed) && !found.boards),
			Option.flatMap(failed =>
				pipe(
					board.ahead,
					Array.flatMap(Struct.get('legs')),
					Array.findFirst(
						other =>
							!other.past && Option.isNone(other.failed) && DateTime.isLessThan(other.departsAt, failed.arrivesAt)
					)
				)
			),
			Option.orElse(() => leg),
			Option.map(Struct.get('id'))
		)
	})
}
