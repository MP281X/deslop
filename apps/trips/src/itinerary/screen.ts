import {Array, DateTime, Equal, Option, Predicate, Result, Struct, pipe} from 'effect'

import {inZone} from '@deslop/components/format'

import {legOf} from './shared.ts'
import type {UpdateOptions} from './shared.ts'

import {journeysOf} from '#connections/shared.ts'
import {autoStartOf, gaveWay, legIndexOf} from '#journey/shared.ts'
import type {RideId, RideList} from '#rides/contract.ts'
import {afterArrival, byDeparture, cancelledOf, departureOf} from '#rides/shared.ts'

export type Itinerary = ReturnType<typeof itineraryAt>
// One travel day (trip): the leg it is at and all legs in order.
export type TripDay = Itinerary['days'][number]

// Every travel day whole, in the order it is travelled.
function itineraryAt(rides: RideList, now: DateTime.Utc, options: UpdateOptions) {
	const [upcoming, past] = Array.partition(journeysOf(rides), day => {
		const coming = Array.some(day, ride => !afterArrival(ride, now))
		const section = {
			active: (day[legIndexOf(day, now)] ?? day[0]).id,
			coming,
			id: day[0].id,
			journey: day,
			legs: Array.map(day, (_ride, index) => legOf(day, index, now, options))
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
		// The ride Trips opens on, everywhere: the first still to arrive, else the last to, for its hour, else the last one travelled.
		next: Option.firstSomeOf([
			Array.findFirst(standing, leg => !leg.past),
			Array.last(standing),
			Option.flatMap(Array.last(days), day => Array.last(day.legs))
		]),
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

// A day keeps its first ride's link through every change. When activity windows overlap,
// prefer the next departure; without a clear winner keep the linked day's document.
export function activityRide(board: Itinerary, id: RideId, now: DateTime.Utc) {
	return Option.flatMap(dayOf(board, id), day => {
		const current = pipe(
			board.ahead,
			Array.filter(other => DateTime.isLessThanOrEqualTo(autoStartOf(other.journey), now)),
			Array.flatMap(other =>
				Array.filter(other.legs, leg => leg.id === other.active && !leg.past && !cancelledOf(leg.ride))
			),
			Array.map(Struct.get('ride'))
		)
		if (current.length < 2 || !Array.some(current, ride => ride.id === day.active)) return Option.some(day.active)
		const [first, second] = pipe(
			current,
			Array.filter(ride => DateTime.isGreaterThanOrEqualTo(departureOf(ride), now)),
			Array.sort(byDeparture)
		)
		return pipe(
			Option.fromUndefinedOr(first),
			Option.filter(ride => Predicate.isUndefined(second) || byDeparture(ride, second) !== 0),
			Option.map(Struct.get('id'))
		)
	})
}
