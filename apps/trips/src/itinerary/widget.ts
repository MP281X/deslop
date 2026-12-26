import {Array, DateTime, Function, Option, Schema, String, Struct, pipe} from 'effect'

import {dayOf, isSameDay, noneOf} from '@deslop/components/format'
import {widgetOf} from '@deslop/runtime/server/widget'

import {itinerary} from './screen.ts'

import type {Place, RideList} from '#rides/contract.ts'
import {afterArrival, nextGateExpiry} from '#rides/shared.ts'

class Stop extends Schema.Class<Stop, {readonly brand: unique symbol}>('trips/Stop')({
	late: Schema.Boolean,
	place: Schema.String,
	time: Schema.String
}) {}

class Fact extends Schema.Class<Fact, {readonly brand: unique symbol}>('trips/Fact')({
	label: Schema.String,
	value: Schema.String
}) {}

// The rides to come, the next one first: a larger size draws more of them.
export const TripsWidget = widgetOf(
	Schema.Struct({
		rides: Schema.Array(
			Schema.Struct({
				// The day it leaves, where that isn't today.
				day: Schema.OptionFromOptionalKey(Schema.String),
				// Why it won't run, or can't be reached.
				failed: Schema.OptionFromOptionalKey(Schema.String),
				from: Stop,
				link: Schema.String,
				// Where to stand, as far as it is known.
				post: Schema.OptionFromOptionalKey(Fact),
				// From then on nobody can say it still holds.
				postUntil: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis),
				// Where to sit.
				seat: Schema.Array(Fact),
				symbol: Schema.String,
				to: Stop
			})
		)
	})
)

// How many rides the largest size draws.
const RIDES = 7

function stopOf(place: Place, time: string, was: Option.Option<string>) {
	return Stop.make({late: Option.isSome(was), place: Option.getOrElse(place.city, () => place.name), time})
}

export function tripsWidget(rides: RideList, now: DateTime.Utc): typeof TripsWidget.Type {
	const board = itinerary(rides, now)
	const coming = pipe(
		board.standing,
		// From the ride Trips opens on.
		Array.dropWhile(leg => !Option.exists(board.next, next => next.id === leg.id)),
		Array.filter(leg => !leg.past && !afterArrival(leg.ride, now)),
		Array.take(RIDES),
		Array.map(leg => {
			// The day at the station it leaves from, as its time is.
			const departs = DateTime.makeZonedUnsafe(leg.departsAt, {timeZone: leg.ride.from.timeZone})
			return {
				day: Option.liftPredicate(dayOf(departs, now), () => !isSameDay(departs, now)),
				failed: leg.failed,
				from: stopOf(leg.ride.from, leg.departs, leg.departsWas),
				link: `/day/${leg.id}`,
				post: Option.firstSomeOf([
					Option.map(leg.gate, gate => Fact.make({label: leg.post, value: gate.value})),
					Option.map(leg.seen, seen => Fact.make({label: `Last ${String.toLowerCase(leg.post)}`, value: seen.value}))
				]),
				postUntil: Option.flatMap(leg.gate, () => nextGateExpiry([leg.ride], now)),
				seat: Array.getSomes([
					Option.map(leg.coach, value => Fact.make({label: 'Coach', value})),
					Option.map(leg.seat, value => Fact.make({label: 'Seat', value}))
				]),
				symbol: leg.symbol,
				to: stopOf(leg.ride.to, leg.arrives, leg.arrivesWas)
			}
		})
	)
	return {
		link: pipe(Array.head(coming), Option.map(Struct.get('link')), Option.getOrElse(Function.constant('/'))),
		scene: {rides: coming},
		spoken: Option.match(Array.head(coming), {
			onNone: () => noneOf('trips'),
			onSome: ride =>
				`${ride.from.place} ${ride.from.time} to ${ride.to.place} ${ride.to.time}${Option.match(ride.day, {onNone: Function.constant(''), onSome: on => `, ${on}`})}`
		})
	}
}
