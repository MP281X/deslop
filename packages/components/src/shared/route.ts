import {Array, Function, Number, Option, pipe} from 'effect'

// One stop on a journey's strip: its name over its dot, its time under it, and what happens there, such as `6m · P2 → 9` for a change, in the warning ink when it needs attention.
export type RouteStop = {
	readonly alert: boolean
	readonly name: string
	readonly note: Option.Option<string>
	readonly time: string
}

// A journey drawn to scale: its stops in order and how long each ride between two of them lasts, so each line is as long as its ride.
export type Route = {readonly stops: readonly RouteStop[]; readonly weights: readonly number[]}

// Where each stop sits along the strip, from 0 to 1: rides keep their share of the journey, and stops spread evenly when no ride has a length.
export function routePlaces(route: Route) {
	const gaps = Number.decrement(route.stops.length)
	const rides = pipe(
		route.weights,
		Array.take(Number.max(gaps, 0)),
		Array.map(weight => Number.max(weight, 0))
	)
	const total = Number.sumAll(rides)
	if (gaps < 1) return Array.map(route.stops, Function.constant(0))
	if (total <= 0) return Array.map(route.stops, (_, index) => index / gaps)
	return pipe(
		rides,
		Array.scan(0, Number.sum),
		Array.map(running => running / total)
	)
}

// The strip in one sentence for VoiceOver and the screen reader: `Milano 21:27, Verona 22:43, change 6m · P2 → 9, Venezia 23:55`.
export function routeLabel(route: Route) {
	return pipe(
		route.stops,
		Array.map(stop =>
			Array.join(
				[`${stop.name} ${stop.time}`, ...Option.toArray(Option.map(stop.note, note => `change ${note}`))],
				', '
			)
		),
		Array.join(', ')
	)
}
