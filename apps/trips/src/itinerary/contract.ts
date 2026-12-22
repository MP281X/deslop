import {Array, DateTime, Duration, Effect, HashSet, Option, Order, Schema, Struct, pipe} from 'effect'

import {Command, Route, Router} from 'effect/ui'

import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {Board, FlightId} from '#flights/contract.ts'
import type {FlightList} from '#flights/contract.ts'

// The most flights a saved board holds, well inside what a device keeps of it even with several travellers on each.
const SAVED_FLIGHTS = 400

export type TripsRoute = typeof TripsRoute.Type
// The trips, and one travel day opened by any of its trains: the train's id keeps the deep link stable through a change of trains, and `ticket=open`, the Live Activity's tap, opens its ticket.
export const TripsRoute = Route.union({
	Day: Route.make('/day/:id', {
		params: {id: FlightId},
		search: {ticket: Schema.OptionFromOptionalKey(Schema.Literal('open'))}
	}),
	Home: Route.make('/'),
	NotFound: Route.make('/*')
})

export const home = TripsRoute.Home()

export function dayRoute(id: FlightId) {
	return TripsRoute.Day({params: {id}, search: {ticket: Option.none()}})
}

// The train a day was opened by; its travel day supplies the rest.
export function targetOf(route: TripsRoute) {
	if (!TripsRoute.isAnyOf(['Day'])(route)) return Option.none<FlightId>()
	return Option.some(route.params.id)
}

// The train whose ticket the Live Activity asked for.
export function ticketLinkOf(route: TripsRoute) {
	return TripsRoute.isAnyOf(['Day'])(route) && Option.isSome(route.search.ticket)
		? Option.some(route.params.id)
		: Option.none<FlightId>()
}

export function isOpen(route: TripsRoute) {
	return Option.isSome(targetOf(route))
}

// A day opens as a new page from the list, and in place of the day it replaces.
export function navigateTo(from: TripsRoute, to: TripsRoute) {
	if (!isOpen(from)) return Command.asNoop(Router.push(TripsRoute, to))
	return Command.asNoop(Router.replace(TripsRoute, to))
}

export function hasFlight(flights: FlightList, id: FlightId) {
	return Array.some(flights, flight => flight.id === id)
}

// An invalid deep link is still missing; only a flight that actually disappeared sends its reader back.
export function flightDisappeared(after: FlightList, before: Option.Option<FlightList>, id: Option.Option<FlightId>) {
	return Option.exists(
		Option.all({before, id}),
		found => hasFlight(found.before, found.id) && !hasFlight(after, found.id)
	)
}

export class LocalBoard extends Schema.Class<LocalBoard, {readonly brand: unique symbol}>('trips/LocalBoard')({
	board: Board,
	savedAt: DateTimeUtcFromFiniteMillis,
	signOut: Schema.Boolean
}) {}

// The whole board, travellers and tickets included, so a pass opens with no connection.
export class SavedTrips extends Board.extend<SavedTrips>('trips/SavedTrips')({
	flights: Board.fields.flights.check(Schema.isMaxLength(SAVED_FLIGHTS))
}) {}

// Flights still ahead or landed within the day, which a traveller needs with no connection.
function currentFlights(board: Pick<Board, keyof typeof Board.fields>, now: DateTime.Utc) {
	const since = DateTime.subtractDuration(now, Duration.days(1))
	return Array.filter(board.flights, flight => DateTime.isGreaterThan(flight.arrives, since))
}

// The board to save: upcoming flights first, then the recent history that fits, with only the tickets of the flights kept; history never pushes the trips ahead out of the copy.
export function savedTrips(board: Pick<Board, keyof typeof Board.fields>, now: DateTime.Utc) {
	const ahead = Array.sortWith(currentFlights(board, now), Struct.get('departs'), DateTime.Order)
	const aheadIds = HashSet.fromIterable(Array.map(ahead, Struct.get('id')))
	const history = pipe(
		board.flights,
		Array.filter(flight => !HashSet.has(aheadIds, flight.id)),
		Array.sortWith(Struct.get('arrives'), Order.flip(DateTime.Order))
	)
	const kept = HashSet.fromIterable(
		pipe([...ahead, ...history], Array.take(SAVED_FLIGHTS), Array.map(Struct.get('id')))
	)
	return SavedTrips.make({
		documents: Array.filter(board.documents, doc => HashSet.has(kept, doc.flightId)),
		flights: Array.filter(board.flights, flight => HashSet.has(kept, flight.id))
	})
}

// Automatically download upcoming and recently arrived tickets. Already saved older tickets stay available.
export const keptTickets = Effect.fn('Itinerary.keptTickets')(function* (
	board: Pick<Board, keyof typeof Board.fields>
) {
	const current = HashSet.fromIterable(Array.map(currentFlights(board, yield* DateTime.now), Struct.get('id')))
	return pipe(
		board.documents,
		Array.filter(doc => HashSet.has(current, doc.flightId)),
		Array.map(Struct.get('id')),
		Array.dedupe
	)
})
