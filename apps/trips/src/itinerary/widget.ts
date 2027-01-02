import {Array, DateTime, Function, Option, Record, Schema, String, Struct, pipe} from 'effect'

import {dayOf, isSameDay, noneOf} from '@deslop/components/format'
import {Tone} from '@deslop/components/tokens'
import {widgetOf} from '@deslop/runtime/server/widget'

import {itinerary} from './screen.ts'
import type {GateInfo, Leg, SeenGate} from './shared.ts'

import type {Place, RideList} from '#rides/contract.ts'
import {afterArrival, alightsExpiry, nextGateExpiry} from '#rides/shared.ts'

class Stop extends Schema.Class<Stop, {readonly brand: unique symbol}>('trips/Stop')({
	late: Schema.Boolean,
	place: Schema.String,
	time: Schema.String
}) {}

class Fact extends Schema.Class<Fact, {readonly brand: unique symbol}>('trips/Fact')({
	label: Schema.String,
	value: Schema.String
}) {}

// The coming change right after a leg: its length (or Check connection / Connection cancelled) and the next platform once known.
class WidgetChange extends Schema.Class<WidgetChange, {readonly brand: unique symbol}>('trips/WidgetChange')({
	// The station it leaves from, when that is another one.
	place: Schema.OptionFromOptionalKey(Schema.String),
	post: Schema.OptionFromOptionalKey(Fact),
	postUntil: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis),
	text: Schema.String,
	tone: Schema.OptionFromOptionalKey(Tone)
}) {}

// The rides to come, the next one first: a larger size draws more of them.
export const TripsWidget = widgetOf(
	Schema.Struct({
		rides: Schema.Array(
			Schema.Struct({
				// Under way now; flips offline once `departsAt` passes on a non-held ride.
				aboard: Schema.OptionFromOptionalKey(Schema.Literal(true)),
				// Where it gets in, once its operator named it.
				alights: Schema.OptionFromOptionalKey(Fact),
				// From then on nobody can say it still holds.
				alightsUntil: Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromMillis),
				// When this ride ends, so an offline widget moves on to the next one at its arrival.
				arrivesAt: Schema.DateTimeUtcFromMillis,
				// The coming change onto the next ride, from the journey timeline.
				change: Schema.OptionFromOptionalKey(WidgetChange),
				// The day it leaves, where that isn't today.
				day: Schema.OptionFromOptionalKey(Schema.String),
				// When this ride leaves, so an offline widget switches from platform/seat to the coming change on boarding.
				departsAt: Schema.DateTimeUtcFromMillis,
				// Why it won't run, or can't be reached.
				failed: Schema.OptionFromOptionalKey(Schema.String),
				from: Stop,
				// Overdue past departure or arrival with a fresh report: wait for news before advancing offline.
				held: Schema.OptionFromOptionalKey(Schema.Literal(true)),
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

// Its city, or its own name where the change is between two stations.
function stopOf(
	place: Place,
	time: string,
	options: {readonly elsewhere: boolean; readonly was: Option.Option<string>}
) {
	return Stop.make({
		late: Option.isSome(options.was),
		place: pipe(
			place.city,
			Option.filter(() => !options.elsewhere),
			Option.getOrElse(() => place.name)
		),
		time
	})
}

function postFact(post: string, gate: Option.Option<GateInfo>, seen: Option.Option<SeenGate>) {
	return Option.firstSomeOf([
		Option.map(gate, found => Fact.make({label: post, value: found.value})),
		Option.map(seen, found => Fact.make({label: `Last ${String.toLowerCase(post)}`, value: found.value}))
	])
}

function gateExpiry(leg: Option.Option<Leg>, gate: Option.Option<GateInfo>, now: DateTime.Utc) {
	return Option.flatMap(gate, () => Option.flatMap(leg, found => nextGateExpiry([found.ride], now)))
}

export function tripsWidget(rides: RideList, now: DateTime.Utc): typeof TripsWidget.Type {
	const board = itinerary(rides, now)
	const byId = pipe(board.ahead, Array.flatMap(Struct.get('legs')), Record.fromIterableBy(Struct.get('id')))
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
				aboard: Option.liftPredicate(
					true as const,
					() => Option.isNone(leg.failed) && (leg.phase === 'airborne' || leg.phase === 'taxiing')
				),
				alights: Option.map(leg.alights, found =>
					Fact.make({
						label: Option.isSome(found.seenAt) ? `Last ${String.toLowerCase(leg.post)}` : leg.post,
						value: found.value
					})
				),
				alightsUntil: alightsExpiry(leg.ride, now),
				arrivesAt: leg.arrivesAt,
				change: Option.map(leg.onward, onward =>
					WidgetChange.make({
						place: Option.liftPredicate(onward.toStation, () => onward.elsewhere),
						post: postFact(onward.next.post, onward.next.gate, onward.next.seen),
						postUntil: gateExpiry(Record.get(byId, onward.next.id), onward.next.gate, now),
						text: onward.shortText,
						tone: onward.tone
					})
				),
				day: Option.liftPredicate(dayOf(departs, now), () => !isSameDay(departs, now)),
				departsAt: leg.departsAt,
				failed: leg.failed,
				from: stopOf(leg.ride.from, leg.departs, {
					elsewhere: Option.exists(leg.incoming, Struct.get('elsewhere')),
					was: leg.departsWas
				}),
				held: Option.liftPredicate(true as const, () => leg.still || leg.arriving),
				link: `/day/${leg.id}`,
				post: postFact(leg.post, leg.gate, leg.seen),
				postUntil: gateExpiry(Option.some(leg), leg.gate, now),
				seat: Array.getSomes([
					Option.map(leg.coach, value => Fact.make({label: 'Coach', value})),
					Option.map(leg.seat, value => Fact.make({label: 'Seat', value}))
				]),
				symbol: leg.symbol,
				to: stopOf(leg.ride.to, leg.arrives, {
					elsewhere: Option.exists(leg.onward, Struct.get('elsewhere')),
					was: leg.arrivesWas
				})
			}
		})
	)
	return {
		link: pipe(Array.head(coming), Option.map(Struct.get('link')), Option.getOrElse(Function.constant('/'))),
		scene: {rides: coming},
		spoken: Option.match(Array.head(coming), {
			onNone: () => noneOf('trips'),
			onSome: ride =>
				`${ride.from.place} ${ride.from.time} to ${ride.to.place} ${ride.to.time}${Option.match(ride.day, {onNone: Function.constant(''), onSome: on => `, ${on}`})}${Option.match(
					ride.failed,
					{onNone: Function.constant(''), onSome: failed => `, ${failed}`}
				)}`
		})
	}
}
