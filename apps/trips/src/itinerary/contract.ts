import {Array, Option, Schema} from 'effect'

import {Command, Route, Router} from 'effect/ui'

import {RideId} from '#rides/contract.ts'
import type {RideList} from '#rides/contract.ts'

export type TripsRoute = typeof TripsRoute.Type
// The trips, and one travel day opened by any of its trains: the train's id keeps the deep link stable through a change of trains, and `ticket=open`, the Live Activity's tap, opens its ticket.
export const TripsRoute = Route.union({
	Day: Route.make('/day/:id', {
		params: {id: RideId},
		search: {ticket: Schema.OptionFromOptionalKey(Schema.Literal('open'))}
	}),
	Home: Route.make('/'),
	NotFound: Route.make('/*'),
	// The trips travelled, newest first.
	Past: Route.make('/past')
})

export const home = TripsRoute.Home()
export const past = TripsRoute.Past()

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
