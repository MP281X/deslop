import {Array, DateTime, Duration, Effect, HashSet, Option, Schema, Struct, pipe} from 'effect'

import {Command, Route, Router} from 'effect/ui'

import {Board, FlightId} from '#flights/contract.ts'
import type {FlightList} from '#flights/contract.ts'

const search = {pane: Schema.OptionFromOptionalKey(Schema.Literals(['list', 'detail']))}
export type TripsRoute = typeof TripsRoute.Type
export const TripsRoute = Route.union({
	Day: Route.make('/day/:id', {params: {id: FlightId}, search}),
	Flight: Route.make('/flight/:id', {params: {id: FlightId}, search}),
	Home: Route.make('/', {search}),
	NotFound: Route.make('/*')
})

export const home = TripsRoute.Home({search: {pane: Option.none()}})

export function flightRoute(id: FlightId) {
	return TripsRoute.Flight({params: {id}, search: {pane: Option.none()}})
}

// The flight a route opens, and whether it is the day the Live Activity links to.
export function targetOf(route: TripsRoute) {
	if (!TripsRoute.isAnyOf(['Day', 'Flight'])(route)) return Option.none()
	return Option.some({day: TripsRoute.isAnyOf(['Day'])(route), id: route.params.id})
}

export function isOpen(route: TripsRoute) {
	return Option.isSome(targetOf(route))
}

// A flight opens as a new page from the list, and in place of the flight it replaces.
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
	signOut: Schema.Boolean
}) {}

// The whole board, travellers and tickets included, so a pass opens with no connection.
export class SavedTrips extends Board.extend<SavedTrips>('trips/SavedTrips')({
	flights: Board.fields.flights.check(Schema.isMaxLength(1000))
}) {}

// Tickets of the flights ahead and those landed within the day; older ones stay on the server.
export const keptTickets = Effect.fn('Itinerary.keptTickets')(function* (
	board: Pick<Board, keyof typeof Board.fields>
) {
	const since = DateTime.subtractDuration(yield* DateTime.now, Duration.days(1))
	const current = HashSet.fromIterable(
		pipe(
			board.flights,
			Array.filter(flight => DateTime.isGreaterThan(flight.arrives, since)),
			Array.map(Struct.get('id'))
		)
	)
	return pipe(
		board.documents,
		Array.filter(doc => HashSet.has(current, doc.flightId)),
		Array.map(Struct.get('id'))
	)
})
