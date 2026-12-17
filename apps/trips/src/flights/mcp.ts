import {Array, DateTime, Duration, Effect, Option, Result, Schema, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {clockIn, inZone, spanOf} from '@deslop/components/format'
import {McpFragment, appOnly, appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {FlightsError, Mode} from './contract.ts'
import type {FlightList} from './contract.ts'
import {ITINERARY, itineraryFailed, itineraryView} from './mcp-app.ts'
import {Flights} from './server.ts'
import {arrived, cancelledOf, departureOf, gateAt, postOf, routeOf} from './shared.ts'

import {comingOf, feederOf} from '#connections/shared.ts'
import {itinerary} from '#itinerary/screen.ts'
import {changeWords, troubleOf} from '#itinerary/shared.ts'
import {delayOf, landingDelayOf} from '#journey/shared.ts'

// The model reads at most this many changed legs; the page lists every coming one.
const CHANGES = 8

// Only the fields the compact model summary can name.
export class SummaryLeg extends Schema.Class<SummaryLeg, {readonly brand: unique symbol}>('trips/SummaryLeg')({
	changes: Schema.Array(Schema.String),
	date: Schema.String,
	departs: Schema.String,
	mode: Mode,
	route: Schema.String
}) {}

// The tool's output schema is its contract with the client: a plain object, with no class definitions to resolve.
export type Summary = typeof Summary.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the itinerary tool publishes this object inline without JSON Schema references
export const Summary = Schema.Struct({
	changed: Schema.Array(
		Schema.Struct({changes: Schema.Array(Schema.String), date: Schema.String, route: Schema.String})
	),
	coming: Schema.Int,
	next: Schema.OptionFromOptionalKey(
		Schema.Struct({date: Schema.String, departs: Schema.String, mode: Mode, route: Schema.String})
	)
})

const showItinerary = Tool.make('show_itinerary', {
	description: 'Next departure and up to eight changed legs. The page shows all upcoming connections by day.',
	failure: FlightsError,
	parameters: Tool.EmptyParams,
	success: Summary
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(ITINERARY))

export const itineraryTools = Toolkit.make(
	showItinerary,
	resultView(showItinerary, ITINERARY),
	Tool.make('itinerary_summary', {
		description: 'The itinerary summary read again, for the itinerary page once it hides the live legs.',
		failure: FlightsError,
		parameters: Tool.EmptyParams,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(ITINERARY)),
	Tool.make('itinerary_legs', {
		description: 'The itinerary summary with every coming leg by day, for the itinerary page.',
		failure: FlightsError,
		parameters: Tool.EmptyParams,
		success: McpFragment
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appOnly(ITINERARY))
)

// Each coming leg with what moved from the plan as booked, in the words the phone uses.
export function legsOf(flights: FlightList, now: DateTime.Utc) {
	return Array.map(comingOf(flights, now), flight => {
		const going = !arrived(flight, now)
		const gate = gateAt(flight, now)
		const delay = delayOf(flight)
		const landing = landingDelayOf(flight)
		return SummaryLeg.make({
			changes: Array.getSomes([
				Option.map(troubleOf(flight, now), Struct.get('reason')),
				Option.liftPredicate(
					`Leaves ${spanOf(Duration.minutes(delay))} late`,
					() => going && !cancelledOf(flight) && delay >= 5
				),
				Option.liftPredicate(`Leaves ${spanOf(Duration.minutes(-delay))} early`, () => going && delay <= -5),
				Option.liftPredicate(
					`Arrives ${spanOf(Duration.minutes(landing))} late`,
					() => !cancelledOf(flight) && landing >= 15 && delay < 5
				),
				Option.flatMap(gate.previous, previous =>
					Option.map(gate.current, current => `${postOf(flight)} moved from ${previous} to ${current}`)
				),
				pipe(
					feederOf(flight, flights),
					Option.map(feeder => changeWords(feeder, flight)),
					Option.filter(Struct.get('tight')),
					Option.map(words => Array.join(Array.getSomes([Option.some(words.label), words.was]), ', '))
				)
			]),
			date: inZone(DateTime.makeZonedUnsafe(departureOf(flight), {timeZone: flight.from.timeZone}), 'weekday'),
			departs: clockIn(departureOf(flight), flight.from.timeZone),
			mode: flight.mode,
			route: routeOf(flight)
		})
	})
}

export function summaryOf(legs: readonly SummaryLeg[]) {
	return {
		changed: pipe(
			legs,
			Array.filter(leg => Array.isReadonlyArrayNonEmpty(leg.changes)),
			Array.take(CHANGES),
			Array.map(leg => ({changes: leg.changes, date: leg.date, route: leg.route}))
		),
		coming: legs.length,
		next: Option.map(Array.head(legs), leg => ({
			date: leg.date,
			departs: leg.departs,
			mode: leg.mode,
			route: leg.route
		}))
	} satisfies Summary
}

export const itineraryToolHandlers = itineraryTools.toLayer(
	Effect.gen(function* () {
		const flights = yield* Flights
		// Opening or hiding the live legs reads the flights again.
		// A read that fails draws why with a retry, so the reader is never left with a bare error.
		const view = Effect.fnUntraced(function* (options: {readonly expanded: boolean}) {
			const read = yield* Effect.result(flights.list)
			if (Result.isFailure(read)) {
				return yield* renderMcp(h => itineraryFailed(h, {expanded: options.expanded, message: read.failure.message}))
			}
			const now = yield* DateTime.now
			const summary = summaryOf(legsOf(read.success, now))
			const board = options.expanded ? Option.some(itinerary(read.success, now, [])) : Option.none()
			return yield* renderMcp(h => itineraryView(h, summary, board))
		})
		return itineraryTools.of({
			itinerary_legs: () => view({expanded: true}),
			itinerary_summary: () => view({expanded: false}),
			show_itinerary: () => flights.list.pipe(Effect.zipWith(DateTime.now, legsOf), Effect.map(summaryOf)),
			show_itinerary_view: input => renderMcp(h => itineraryView(h, input.result, Option.none()))
		})
	})
)
