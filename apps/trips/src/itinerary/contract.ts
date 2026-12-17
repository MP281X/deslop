import {Array, DateTime, Duration, Effect, HashSet, Number, Option, Order, Schema, Struct, pipe} from 'effect'

import {Command, Route, Router} from 'effect/ui'

import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

import {Board, FlightId} from '#flights/contract.ts'
import type {FlightList} from '#flights/contract.ts'

// The most flights a saved board holds.
const SAVED_FLIGHTS = 1000

const search = {
	pane: Schema.OptionFromOptionalKey(Schema.Literals(['list', 'detail'])),
	// The Live Activity's tap: open the leg's document, the one shared for it.
	ticket: Schema.OptionFromOptionalKey(Schema.Literal('open'))
}
export type TripsRoute = typeof TripsRoute.Type
export const TripsRoute = Route.union({
	Day: Route.make('/day/:id', {params: {id: FlightId}, search}),
	Home: Route.make('/', {search}),
	Leg: Route.make('/leg/:id', {params: {id: FlightId}, search}),
	NotFound: Route.make('/*')
})

export const home = TripsRoute.Home({search: {pane: Option.none(), ticket: Option.none()}})

export function legRoute(id: FlightId) {
	return TripsRoute.Leg({params: {id}, search: {pane: Option.none(), ticket: Option.none()}})
}

// Keep the leg itself for its ticket. Its travel day supplies the surrounding itinerary.
export function targetOf(route: TripsRoute) {
	if (!TripsRoute.isAnyOf(['Day', 'Leg'])(route)) return Option.none<FlightId>()
	return Option.some(route.params.id)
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

// The board to save: upcoming flights first, then as much recent history as fits, with only the tickets of the flights kept; history never pushes the trips ahead out of the copy.
export const savedTrips = Effect.fn('Itinerary.savedTrips')(function* (
	board: Pick<Board, keyof typeof Board.fields>,
	now: DateTime.Utc
) {
	const ahead = pipe(
		currentFlights(board, now),
		Array.sortWith(Struct.get('departs'), DateTime.Order),
		Array.take(SAVED_FLIGHTS)
	)
	const aheadIds = HashSet.fromIterable(Array.map(ahead, Struct.get('id')))
	const history = pipe(
		board.flights,
		Array.filter(flight => !HashSet.has(aheadIds, flight.id)),
		Array.sortWith(Struct.get('arrives'), Order.flip(DateTime.Order)),
		Array.take(SAVED_FLIGHTS - ahead.length)
	)
	const priority = [...ahead, ...history]
	function keeping(count: number) {
		const kept = HashSet.fromIterable(pipe(priority, Array.take(count), Array.map(Struct.get('id'))))
		return Board.make({
			documents: Array.filter(board.documents, doc => HashSet.has(kept, doc.flightId)),
			flights: Array.filter(board.flights, flight => HashSet.has(kept, flight.id))
		})
	}
	// Reserve space for the owner and revocation markers in the 1.5 million character limit.
	function fits(count: number) {
		return Effect.map(
			Schema.encodeEffect(Schema.fromJsonString(Board))(keeping(count)),
			text => text.length <= 1_400_000
		)
	}
	// Keep the earliest departures even when upcoming trips alone exceed the limit.
	function most(low: number, high: number): Effect.Effect<number, Schema.SchemaError> {
		if (low >= high) return Effect.succeed(low)
		const middle = Math.ceil((low + high) / 2)
		return Effect.flatMap(fits(middle), fit => (fit ? most(middle, high) : most(low, Number.decrement(middle))))
	}
	if (yield* fits(priority.length)) return keeping(priority.length)
	return keeping(yield* most(0, priority.length))
})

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
