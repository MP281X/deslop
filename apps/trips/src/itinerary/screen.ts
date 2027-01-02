import {Array, DateTime, Equal, Option, Result, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'

import {dayTimeline} from './shared.ts'
import type {UpdateOptions} from './shared.ts'

import {gaveWay, journeysOf} from '#connections/shared.ts'
import type {RideId, RideList} from '#rides/contract.ts'
import {afterArrival} from '#rides/shared.ts'

export type Itinerary = ReturnType<typeof itineraryAt>
// One travel day (trip): its ordered timeline of rides and waits, the active leg, and all legs in order.
export type TripDay = Itinerary['days'][number]

// Every travel day whole, in the order it is travelled.
function itineraryAt(rides: RideList, now: DateTime.Utc, options: UpdateOptions) {
	const [upcoming, past] = Array.partition(journeysOf(rides), day => {
		const coming = Array.some(day, ride => !afterArrival(ride, now))
		const built = dayTimeline(day, now, options)
		const section = {
			active: built.active.ride.id,
			changes: built.changes,
			coming,
			id: day[0].id,
			journey: day,
			legs: built.legs
		}
		return coming ? Result.succeed(section) : Result.fail(section)
	})
	const days = [...past, ...upcoming]
	const standing = pipe(
		upcoming,
		Array.flatMap(Struct.get('legs')),
		Array.filter(leg => !gaveWay(leg.ride, rides, now))
	)
	return {
		// The days to come, soonest first, and the ones travelled, newest first.
		ahead: upcoming,
		behind: Array.reverse(past),
		days,
		// The ride Trips opens on, everywhere: the first still to arrive, else the last to, for its hour; none once nothing is coming or under way.
		next: Option.firstSomeOf([Array.findFirst(standing, leg => !leg.past), Array.last(standing)]),
		// The oldest report among the trains whose next one is late.
		notice: pipe(
			upcoming,
			Array.flatMap(day => Array.getSomes(Array.map(day.legs, Struct.get('overdue')))),
			Option.liftPredicate(Array.isArrayNonEmpty),
			Option.map(Array.min(DateTime.Order)),
			Option.map(at => `No updates since ${inZone(at, 'minute')}`)
		),
		// The rides still ahead, soonest first, without the cancelled ones another took the place of.
		standing
	}
}

// A confirmation, its reply and navigation draw the same data. Keep just the last clock tick and display mode per input.
export function atTick<A extends object, M extends object, B>(draw: (value: A, now: DateTime.Utc, mode: M) => B) {
	const kept = new WeakMap<A, {at: number; mode: M; result: B}>()
	return (value: A, now: DateTime.Utc, mode: M) => {
		const at = DateTime.toEpochMillis(now)
		const previous = kept.get(value)
		if (previous?.at === at && Equal.equals(previous.mode, mode)) return previous.result
		const result = draw(value, now, mode)
		kept.set(value, {at, mode, result})
		return result
	}
}

const boardAt = atTick(itineraryAt)
export function itinerary(rides: RideList, now: DateTime.Utc, options: UpdateOptions = {}) {
	return boardAt(rides, now, {current: options.current !== false})
}

// The day a ride is on.
export function dayOf(board: Itinerary, id: RideId) {
	return Array.findFirst(board.days, day => Array.some(day.legs, leg => leg.id === id))
}

// Whether a ride stands with the trips travelled.
export function travelled(board: Itinerary, id: RideId) {
	return Option.exists(dayOf(board, id), day => !day.coming)
}

// The activity names its own day, even when another train leaves sooner.
export function activityRide(board: Itinerary, id: RideId) {
	return Option.map(dayOf(board, id), Struct.get('active'))
}
