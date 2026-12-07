import {Array, Option, Schema} from 'effect'

import {Command, Route, Router} from 'effect/ui'

import {Board, Flight, FlightId, Traveller} from '#flights/contract.ts'
import type {FlightList} from '#flights/contract.ts'
import {cancelledOf} from '#flights/shared.ts'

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

// Only the operating flight and its travel time are kept, never the passengers, bookings or boarding passes.
const KeptFlight = Flight.json.mapFields(fields => ({
	airline: fields.airline,
	airlineCode: fields.airlineCode,
	arrives: fields.arrives,
	boardingAt: fields.boardingAt,
	cancelled: Schema.Boolean,
	departs: fields.departs,
	from: fields.from,
	id: fields.id,
	live: fields.live,
	mode: fields.mode,
	number: fields.number,
	to: fields.to
}))

export type LocalBoard = typeof LocalBoard.Type
export const LocalBoard = Schema.Struct({board: Board, signOut: Schema.Boolean})

type SavedTrips = typeof SavedTrips.Type
export const SavedTrips = Schema.Struct({
	board: Schema.Struct({
		flights: Schema.Array(KeptFlight).check(Schema.isMaxLength(1000)),
		travel: Board.fields.travel.check(Schema.isMaxLength(256))
	})
})

export function savedTrips(board: Board): SavedTrips {
	return {
		board: {
			flights: Array.map(board.flights, flight => ({
				airline: flight.airline,
				airlineCode: flight.airlineCode,
				arrives: flight.arrives,
				boardingAt: flight.boardingAt,
				cancelled: cancelledOf(flight),
				departs: flight.departs,
				from: flight.from,
				id: flight.id,
				live: Option.map(flight.live, live => ({...live, providerId: Option.none()})),
				mode: flight.mode,
				number: flight.number,
				to: flight.to
			})),
			travel: board.travel
		}
	}
}

export function restoreTrips(saved: SavedTrips) {
	return {
		flights: Array.map(saved.board.flights, flight =>
			Flight.make({
				...flight,
				travellers: Array.getSomes([
					// A cancelled reservation can outlive a provider report; carry only its effect on the board.
					Option.liftPredicate(
						Traveller.make({
							boardingGroup: Option.none(),
							boardingPass: false,
							confirmation: Option.none(),
							name: Option.none(),
							seat: Option.none(),
							status: 'cancelled',
							ticket: Option.none()
						}),
						() => flight.cancelled
					)
				])
			})
		),
		travel: saved.board.travel
	} satisfies Board
}
