import {Array, DateTime, Function, Option, Schema, Struct, pipe} from 'effect'

import {dayOf, isSameDay, noneOf} from '@deslop/components/format'
import {widgetOf} from '@deslop/runtime/server/widget'

import {itinerary, nextRide} from './screen.ts'

import type {Place, RideList} from '#rides/contract.ts'

class Stop extends Schema.Class<Stop, {readonly brand: unique symbol}>('trips/Stop')({
	late: Schema.Boolean,
	place: Schema.String,
	time: Schema.String
}) {}

// The next ride, and the day it leaves where that isn't today.
export const TripsWidget = widgetOf(
	Schema.Struct({
		ride: Schema.OptionFromOptionalKey(
			Schema.Struct({
				day: Schema.OptionFromOptionalKey(Schema.String),
				// It won't run, or can't be reached.
				failed: Schema.Boolean,
				from: Stop,
				to: Stop
			})
		)
	})
)

function stopOf(place: Place, time: string, was: Option.Option<string>) {
	return Stop.make({late: Option.isSome(was), place: Option.getOrElse(place.city, () => place.name), time})
}

export function tripsWidget(rides: RideList, now: DateTime.Utc): typeof TripsWidget.Type {
	const board = itinerary(rides, now)
	return pipe(
		nextRide(board),
		Option.flatMap(id =>
			pipe(
				board.ahead,
				Array.flatMap(Struct.get('legs')),
				Array.findFirst(leg => leg.id === id && !leg.past)
			)
		),
		Option.match({
			onNone: () => ({link: '/', scene: {ride: Option.none()}, spoken: noneOf('trips')}),
			onSome: leg => {
				const from = stopOf(leg.ride.from, leg.departs, leg.departsWas)
				const to = stopOf(leg.ride.to, leg.arrives, leg.arrivesWas)
				// The day at the station it leaves from, as its time is.
				const departs = DateTime.makeZonedUnsafe(leg.departsAt, {timeZone: leg.ride.from.timeZone})
				const day = Option.liftPredicate(dayOf(departs, now), () => !isSameDay(departs, now))
				return {
					link: `/day/${leg.id}`,
					scene: {ride: Option.some({day, failed: Option.isSome(leg.failed), from, to})},
					spoken: `${from.place} ${from.time} to ${to.place} ${to.time}${Option.match(day, {onNone: Function.constant(''), onSome: on => `, ${on}`})}`
				}
			}
		})
	)
}
