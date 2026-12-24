import {Array, DateTime, Duration, Effect, HashSet, Option, Order, Schema, Struct, pipe} from 'effect'

import {Command, Route, Router} from 'effect/ui'

import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {Board, RideId} from '#rides/contract.ts'
import type {RideList} from '#rides/contract.ts'

// The most rides a saved board holds, well inside what a device keeps of it.
const SAVED_RIDES = 400

export type TripsRoute = typeof TripsRoute.Type
// The trips, and one travel day opened by any of its trains: the train's id keeps the deep link stable through a change of trains, and `ticket=open`, the Live Activity's tap, opens its ticket.
export const TripsRoute = Route.union({
	Day: Route.make('/day/:id', {
		params: {id: RideId},
		search: {ticket: Schema.OptionFromOptionalKey(Schema.Literal('open'))}
	}),
	Home: Route.make('/'),
	NotFound: Route.make('/*')
})

export const home = TripsRoute.Home()

export function dayRoute(id: RideId) {
	return TripsRoute.Day({params: {id}, search: {ticket: Option.none()}})
}

// The train a day was opened by; its travel day supplies the rest.
export function targetOf(route: TripsRoute) {
	if (!TripsRoute.isAnyOf(['Day'])(route)) return Option.none<RideId>()
	return Option.some(route.params.id)
}

// The train whose ticket the Live Activity asked for.
export function ticketLinkOf(route: TripsRoute) {
	return TripsRoute.isAnyOf(['Day'])(route) && Option.isSome(route.search.ticket)
		? Option.some(route.params.id)
		: Option.none<RideId>()
}

// A day opens as a new page from the list, and in place of the day it replaces.
export function navigateTo(from: TripsRoute, to: TripsRoute) {
	if (Option.isNone(targetOf(from))) return Command.asNoop(Router.push(TripsRoute, to))
	return Command.asNoop(Router.replace(TripsRoute, to))
}

export function hasRide(rides: RideList, id: RideId) {
	return Array.some(rides, ride => ride.id === id)
}

export class LocalBoard extends Schema.Class<LocalBoard, {readonly brand: unique symbol}>('trips/LocalBoard')({
	board: Board,
	savedAt: DateTimeUtcFromFiniteMillis,
	signOut: Schema.Boolean
}) {}

// The whole board, tickets included, so a pass opens with no connection.
export class SavedTrips extends Board.extend<SavedTrips>('trips/SavedTrips')({
	rides: Board.fields.rides.check(Schema.isMaxLength(SAVED_RIDES))
}) {}

// Rides still ahead or landed within the day, which a traveller needs with no connection.
function currentRides(board: Pick<Board, keyof typeof Board.fields>, now: DateTime.Utc) {
	const since = DateTime.subtractDuration(now, Duration.days(1))
	return Array.filter(board.rides, ride => DateTime.isGreaterThan(ride.arrives, since))
}

// The board to save: upcoming rides first, then the recent history that fits, with only the tickets of the rides kept; history never pushes the trips ahead out of the copy.
export function savedTrips(board: Pick<Board, keyof typeof Board.fields>, now: DateTime.Utc) {
	const ahead = Array.sortWith(currentRides(board, now), Struct.get('departs'), DateTime.Order)
	const aheadIds = HashSet.fromIterable(Array.map(ahead, Struct.get('id')))
	const history = pipe(
		board.rides,
		Array.filter(ride => !HashSet.has(aheadIds, ride.id)),
		Array.sortWith(Struct.get('arrives'), Order.flip(DateTime.Order))
	)
	const kept = HashSet.fromIterable(pipe([...ahead, ...history], Array.take(SAVED_RIDES), Array.map(Struct.get('id'))))
	return SavedTrips.make({
		documents: Array.filter(board.documents, doc => HashSet.has(kept, doc.rideId)),
		rides: Array.filter(board.rides, ride => HashSet.has(kept, ride.id))
	})
}

// Automatically download upcoming and recently arrived tickets. Already saved older tickets stay available.
export const keptTickets = Effect.fn('Itinerary.keptTickets')(function* (
	board: Pick<Board, keyof typeof Board.fields>
) {
	const current = HashSet.fromIterable(Array.map(currentRides(board, yield* DateTime.now), Struct.get('id')))
	return pipe(
		board.documents,
		Array.filter(doc => HashSet.has(current, doc.rideId)),
		Array.map(Struct.get('id')),
		Array.dedupe
	)
})
