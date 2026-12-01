import {Command, Route, Router} from '@effect/ui'

import {Array, Option, Schema, pipe} from 'effect'

import {Board, Flight, FlightId, Traveller} from '#flights/contract.ts'
import type {FlightList} from '#flights/contract.ts'
import {cancelledOf} from '#flights/shared.ts'

const search = {pane: Schema.optionalKey(Schema.Literals(['list', 'detail']))}
export type TripsRoute = typeof TripsRoute.Type
export const TripsRoute = Route.union({
	Day: Route.make('/day/:id', {params: {id: FlightId}, search}),
	Flight: Route.make('/flight/:id', {params: {id: FlightId}, search}),
	Home: Route.make('/', {search}),
	NotFound: Route.make('/*')
})

export const home = TripsRoute.Home({search: {}})

export function flightRoute(id: FlightId) {
	return TripsRoute.Flight({params: {id}, search: {}})
}

// The flight a route opens, and whether it is the day the Live Activity links to.
export function targetOf(route: TripsRoute) {
	if (!TripsRoute.isAnyOf(['Day', 'Flight'])(route)) return undefined
	return {day: TripsRoute.isAnyOf(['Day'])(route), id: route.params.id}
}

export function isOpen(route: TripsRoute) {
	return targetOf(route) !== undefined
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
export function flightDisappeared(after: FlightList, before?: FlightList, id?: FlightId) {
	return id !== undefined && before !== undefined && hasFlight(before, id) && !hasFlight(after, id)
}

function rememberedRoute(route: TripsRoute, flights: FlightList) {
	const target = targetOf(route)
	if (target !== undefined && !hasFlight(flights, target.id)) return home
	return route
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
	}),
	path: Schema.String.check(Schema.isMaxLength(256))
})

export function savedTrips(board: Board, route: TripsRoute): SavedTrips {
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
				number: flight.number,
				to: flight.to
			})),
			travel: board.travel
		},
		path: TripsRoute.print(rememberedRoute(route, board.flights))
	}
}

export function restoreTrips(saved: SavedTrips) {
	const flights = Array.map(saved.board.flights, flight =>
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
	)
	return {
		board: {flights, travel: saved.board.travel} satisfies Board,
		route: pipe(
			TripsRoute.parse(saved.path),
			Option.filter(route => !TripsRoute.isAnyOf(['NotFound'])(route)),
			Option.map(route => rememberedRoute(route, flights))
		)
	}
}
