import {Array, DateTime, Duration, Effect, HashMap, Option, Schema, Struct, Tuple, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {clockIn, inZone, spanOf} from '@deslop/components/format'
import {appView, renderMcp, resultView} from '@deslop/runtime/server/mcp-app'

import {FlightsError, Mode} from './contract.ts'
import type {Flight, FlightList} from './contract.ts'
import {ITINERARY} from './mcp-app.ts'
import {Flights} from './server.ts'
import {airborneReportExpired, arrived, cancelledOf, departureOf, gateAt, postOf, routeOf} from './shared.ts'

import {comingOf, feederOf} from '#connections/shared.ts'
import {tripOf} from '#home/screen.ts'
import {tripAnswer} from '#home/web.ts'
import {itinerary} from '#itinerary/screen.ts'
import {changeWords, postMove, troubleOf} from '#itinerary/shared.ts'
import {delayOf, landingDelayOf} from '#journey/shared.ts'

// The model reads at most this many changed legs; the page lists every coming one.
const CHANGES = 8

// Only the fields the compact model summary can name.
export class SummaryLeg extends Schema.Class<SummaryLeg, {readonly brand: unique symbol}>('trips/SummaryLeg')({
	changes: Schema.Array(Schema.String),
	date: Schema.String,
	departs: Schema.String,
	// How late it runs while its report is fresh, as every surface words it.
	late: Schema.Option(Schema.String),
	mode: Mode,
	// Where it is boarded once posted, with the move when it changed: `Platform 4 → 9`.
	platform: Schema.Option(Schema.String),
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
		Schema.Struct({
			date: Schema.String,
			departs: Schema.String,
			late: Schema.OptionFromOptionalKey(Schema.String),
			mode: Mode,
			platform: Schema.OptionFromOptionalKey(Schema.String),
			route: Schema.String
		})
	)
})

const showItinerary = Tool.make('show_itinerary', {
	description:
		'Next departure with its platform and how late it runs, and up to eight changed trains. Its view shows the next trip: the time left, then each train’s platform, coach, seats and delay.',
	failure: FlightsError,
	parameters: Tool.EmptyParams,
	success: Summary
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)
	.annotate(Tool.Meta, appView(ITINERARY))

export const itineraryTools = Toolkit.make(
	showItinerary,
	// The page's rail for the next travel day: the legs are read here and reach only the view, never the model.
	resultView(showItinerary, ITINERARY)
)

// A leg that landed, or whose last report in the air ran out, is behind the traveller, as the view counts it.
function behind(flight: Flight, now: DateTime.Utc) {
	return arrived(flight, now) || airborneReportExpired(flight, now)
}

// Each coming leg with what moved from the plan as booked, in the words the phone uses.
export function legsOf(flights: FlightList, now: DateTime.Utc) {
	// The board's own legs, so the model reads the platform and lateness in the words the screens show.
	const shown = HashMap.fromIterable(
		pipe(
			itinerary(flights, now).days,
			Array.filter(day => !day.lost),
			Array.flatMap(day => Array.map(day.legs, leg => Tuple.make(leg.id, leg)))
		)
	)
	return pipe(
		comingOf(flights, now),
		Array.filter(flight => HashMap.has(shown, flight.id) && !behind(flight, now)),
		Array.map(flight => {
			const leg = HashMap.get(shown, flight.id)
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
						Option.map(gate.current, current => postMove(postOf(flight), previous, current))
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
				late: Option.flatMap(leg, Struct.get('lateText')),
				mode: flight.mode,
				platform: Option.flatMap(leg, found =>
					Option.map(found.gate, post =>
						Option.match(post.previous, {
							onNone: () => `${post.label} ${post.value}`,
							onSome: previous => postMove(post.label, previous, post.value)
						})
					)
				),
				route: routeOf(flight)
			})
		})
	)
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
			late: leg.late,
			mode: leg.mode,
			platform: leg.platform,
			route: leg.route
		}))
	} satisfies Summary
}

export const itineraryToolHandlers = itineraryTools.toLayer(
	Effect.map(Flights, flights =>
		itineraryTools.of({
			show_itinerary: () => flights.list.pipe(Effect.zipWith(DateTime.now, legsOf), Effect.map(summaryOf)),
			// The next trip alone: the time left and a line per leg, read-only and without a code or a name.
			show_itinerary_view: Effect.fnUntraced(function* () {
				const now = yield* DateTime.now
				const trip = pipe(
					itinerary(yield* flights.list, now).next,
					Option.filter(Struct.get('coming')),
					Option.map(day => tripOf(day, now))
				)
				return yield* renderMcp(h => tripAnswer(h, trip))
			})
		})
	)
)
