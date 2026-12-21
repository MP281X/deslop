import {Array, Function, HashMap, Number, Option, Order, Struct, Tuple, pipe} from 'effect'

// Half the strip is shared evenly between the rides and the rest by their length, so a 14 min feeder before a 3 h ride still leaves room for both stations' names.
const EVEN_SHARE = 0.5

// One stop on a journey's strip: its name over its dot, its time under it, and what happens there, such as `6m · P2 → 9` for a change, in the warning ink when it needs attention.
export type RouteStop = {
	readonly alert: boolean
	readonly name: string
	readonly note: Option.Option<string>
	readonly time: string
}

// A journey drawn to scale: its stops in order and how long each ride between two of them lasts, so each line is as long as its ride.
export type Route = {readonly stops: readonly RouteStop[]; readonly weights: readonly number[]}

// Where each stop sits along the strip, from 0 to 1: longer rides draw longer, every ride keeps room for its names, and stops spread evenly when no ride has a length.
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
		Array.map(ride => EVEN_SHARE / gaps + (1 - EVEN_SHARE) * (ride / total)),
		Array.scan(0, Number.sum)
	)
}

// Each ride's share of the strip, as `routePlaces` lays it out, for a strip that draws its own stops.
export function routeShares(route: Route) {
	const places = routePlaces(route)
	return pipe(
		places,
		Array.drop(1),
		Array.zipWith(places, (next, place) => next - place)
	)
}

// The strip in one sentence for VoiceOver and the screen reader: `Milano 21:27, Verona 22:43, change 6m · P2 → 9, Venezia 23:55`.
export function routeLabel(route: Route) {
	return pipe(
		route.stops,
		Array.map(stop =>
			Array.join(
				[
					`${stop.name} ${stop.time}`,
					...Option.toArray(Option.map(stop.note, note => `${stop.alert ? 'tight change' : 'change'} ${note}`))
				],
				', '
			)
		),
		Array.join(', ')
	)
}

// The room kept between two stops' labels on a strip, in points or pixels.
export const ROUTE_LABEL_GAP = 8

// One stop's labels as a strip lays them out: where its dot sits, from 0 to 1, the width of its name or its time, whichever is wider, and whether it needs attention.
export type RouteLabel = {readonly alert: boolean; readonly place: number; readonly width: number}

// A stop whose labels the strip still tries to show, by its place among all the stops.
type ShownLabel = RouteLabel & {readonly index: number}

// A middle stop, and how close its dot comes to its shown neighbours'.
type CrowdedLabel = ShownLabel & {readonly room: number}

// Where a stop's labels start along its strip and how wide they may run, narrower than they are only for an end cut short.
export type RouteSpot = {readonly start: number; readonly width: number}

// How wide the two ends may run in `room`: whole where both fit, else the shorter whole while it fits in half and the longer cut to what is left, or both cut to half.
function endWidths(first: number, final: number, room: number) {
	if (first + final <= room) return Tuple.make(first, final)
	if (first <= room / 2) return Tuple.make(first, room - first)
	const trailing = Number.min(final, room / 2)
	return Tuple.make(room - trailing, trailing)
}

// The ends alone, each at its edge and cut short where both cannot fit whole; a lone stop keeps the leading edge.
function fitEnds(labels: readonly RouteLabel[], width: number) {
	const last = Number.decrement(labels.length)
	const first = labels[0]?.width ?? 0
	if (last === 0) return [Option.some({start: 0, width: Number.min(first, width)})]
	const [leading, trailing] = endWidths(first, labels[last]?.width ?? 0, width - ROUTE_LABEL_GAP)
	return Array.map(labels, (_, index) =>
		index === 0
			? Option.some({start: 0, width: leading})
			: Option.liftPredicate({start: width - trailing, width: trailing}, () => index === last)
	)
}

// Each stop's start once `shown` fits: the first from the leading edge, the last to the trailing edge, the rest centred on their dots, then nudged apart so no two come closer than the gap and kept inside the strip. Where they cannot all fit, it tries again without the middle stop that gives way first, a quiet one before one that needs attention and then the most crowded; with no middle stop left, only the ends keep their labels.
function fitShown(
	labels: readonly RouteLabel[],
	shown: readonly ShownLabel[],
	width: number
): readonly Option.Option<RouteSpot>[] {
	const last = Number.decrement(labels.length)
	const [, pushed] = Array.mapAccum(shown, Option.none<number>(), (end, stop) => {
		const centred = stop.index === last ? width - stop.width : width * stop.place - stop.width / 2
		const wanted = stop.index === 0 ? 0 : centred
		const start = Option.match(end, {
			onNone: () => wanted,
			onSome: found => Number.max(wanted, found + ROUTE_LABEL_GAP)
		})
		return [Option.some(start + stop.width), {start, width: stop.width}]
	})
	const [, pulled] = pipe(
		pushed,
		Array.reverse,
		Array.mapAccum(width + ROUTE_LABEL_GAP, (next, stop) => {
			const start = Number.min(stop.start, next - ROUTE_LABEL_GAP - stop.width)
			return [start, start]
		})
	)
	return pipe(
		pulled,
		Array.reverse,
		Option.liftPredicate(starts => Option.exists(Array.head(starts), first => first >= -0.5)),
		Option.match({
			onNone: () =>
				pipe(
					shown,
					Array.map(
						(stop, at) =>
							({
								...stop,
								room: Number.min(
									stop.place - (shown[Number.decrement(at)]?.place ?? 0),
									(shown[Number.increment(at)]?.place ?? 1) - stop.place
								)
							}) satisfies CrowdedLabel
					),
					Array.drop(1),
					Array.dropRight(1),
					Array.match({
						onEmpty: () => fitEnds(labels, width),
						onNonEmpty: middle => {
							const drop = Array.min(
								middle,
								pipe(
									Order.Boolean,
									Order.mapInput((stop: CrowdedLabel) => stop.alert),
									Order.combine(Order.mapInput(Order.Number, (stop: CrowdedLabel) => stop.room))
								)
							)
							return fitShown(
								labels,
								Array.filter(shown, stop => stop.index !== drop.index),
								width
							)
						}
					})
				),
			onSome: starts => {
				const byStop = pipe(
					shown,
					Array.map(Struct.get('index')),
					Array.zip(Array.zipWith(shown, starts, (stop, start) => ({start, width: stop.width}) satisfies RouteSpot)),
					HashMap.fromIterable
				)
				return Array.map(labels, (_, index) => HashMap.get(byStop, index))
			}
		})
	)
}

// Where each stop's labels start along a strip `width` wide and how wide they may run, or none for a stop that gives up its labels so no two labels overlap; its dot still marks it, and the ends always keep theirs, cut short when even they cannot both fit.
export function fitRouteLabels(labels: readonly RouteLabel[], width: number) {
	return fitShown(
		labels,
		Array.map(labels, (label, index) => ({...label, index})),
		width
	)
}
