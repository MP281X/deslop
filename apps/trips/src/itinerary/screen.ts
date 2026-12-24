import {Array, DateTime, Option, Result, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'

import {legOf} from './shared.ts'
import type {UpdateOptions} from './shared.ts'

import {journeysOf} from '#connections/shared.ts'
import {legIndexOf} from '#journey/shared.ts'
import type {Journey} from '#journey/shared.ts'
import type {RideId, RideList} from '#rides/contract.ts'
import {afterArrival} from '#rides/shared.ts'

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

export type Itinerary = ReturnType<typeof itinerary>

// Every travel day whole, in the order it is travelled.
export function itinerary(rides: RideList, now: DateTime.Utc, options: UpdateOptions = {}) {
	const [upcoming, past] = Array.partition(journeysOf(rides), day => {
		const coming = Array.some(day, ride => !afterArrival(ride, now))
		const section = daySection(day, now, {...options, coming})
		return coming ? Result.succeed(section) : Result.fail(section)
	})
	return {
		// The days to come, soonest first, and the ones travelled, newest first.
		ahead: upcoming,
		behind: Array.reverse(past),
		days: [...past, ...upcoming],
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
		)
	}
}

// The day a ride is on.
export function dayOf(board: Itinerary, id: RideId) {
	return Array.findFirst(board.days, day => Array.some(day.legs, leg => leg.id === id))
}

// Whether a ride stands with the trips travelled.
export function travelled(board: Itinerary, id: RideId) {
	return Option.exists(dayOf(board, id), day => !day.coming)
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
