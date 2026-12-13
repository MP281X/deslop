import {Array, DateTime, Effect, Option, Schema, Struct, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {clockIn} from '@deslop/components/format'
import {McpFragment, appOnly, appView, renderMcp} from '@deslop/runtime/server/mcp-app'
import {CurrentUser} from '@deslop/runtime/shared/auth'

import {FlightsError, Mode, ImportError, ImportId, TicketSource} from './contract.ts'
import type {FlightList} from './contract.ts'
import {BookingSource} from './import.ts'
import {ITINERARY} from './mcp-app.ts'
import {Flights} from './server.ts'
import {arrived, cancelledOf, departureOf, gateAt, postOf, routeOf} from './shared.ts'

import {comingOf, feederOf} from '#connections/shared.ts'
import {directory} from '#home/web.ts'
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
export type Change = typeof Change.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the itinerary tool publishes this object inline without JSON Schema references
export const Change = Schema.Struct({changes: Schema.Array(Schema.String), date: Schema.String, route: Schema.String})

export type Summary = typeof Summary.Type
// oxlint-disable-next-line @deslop/lint/schema-class -- the itinerary tool publishes this object inline without JSON Schema references
export const Summary = Schema.Struct({
	changed: Schema.Array(Change),
	coming: Schema.Int,
	next: Schema.OptionFromOptionalKey(
		Schema.Struct({date: Schema.String, departs: Schema.String, mode: Mode, route: Schema.String})
	)
})

export const itineraryTools = Toolkit.make(
	Tool.make('show_itinerary', {
		description: 'Next departure and up to eight changed legs. The page shows all upcoming connections by day.',
		failure: FlightsError,
		parameters: Tool.EmptyParams,
		success: Summary
	})
		.annotate(Tool.Readonly, true)
		.annotate(Tool.Strict, true)
		.annotate(Tool.Meta, appView(ITINERARY)),
	Tool.make('import_booking', {
		dependencies: [CurrentUser],
		description:
			'Import booking text only on explicit request. May use paid extraction and change existing legs. Supply a new UUID per import and reuse it for retries.',
		failure: Schema.Union([FlightsError, ImportError]),
		parameters: Schema.Struct({id: ImportId, text: TicketSource.cases.text.fields.text}),
		success: Schema.Struct({
			added: Schema.Natural,
			cancelled: Schema.Natural,
			removed: Schema.Natural,
			unchanged: Schema.Natural,
			unmatchedCancellations: Schema.Natural,
			updated: Schema.Natural
		})
	})
		.annotate(Tool.Destructive, true)
		.annotate(Tool.Idempotent, true)
		.annotate(Tool.Strict, true),
	Tool.make('itinerary_legs', {
		description: 'Every coming leg by day, for the itinerary page.',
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
				Option.liftPredicate(`Leaves ${delay} min late`, () => going && !cancelledOf(flight) && delay >= 5),
				Option.liftPredicate(`Leaves ${-delay} min early`, () => going && delay <= -5),
				Option.liftPredicate(`Arrives ${landing} min late`, () => !cancelledOf(flight) && landing >= 15 && delay < 5),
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
			date: DateTime.format(departureOf(flight), {
				day: 'numeric',
				locale: 'en-GB',
				month: 'short',
				timeZone: flight.from.timeZone,
				weekday: 'short'
			}),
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
		return itineraryTools.of({
			import_booking: Effect.fnUntraced(function* (input) {
				const source = TicketSource.cases.text.make({text: input.text})
				const booking = yield* flights.save(
					(yield* CurrentUser).id,
					Effect.succeed(BookingSource.cases.read.make({source, walletPass: false})),
					'mcp',
					Option.some({bytes: new TextEncoder().encode(input.text), id: input.id, type: 'text'})
				)
				return {
					added: booking.receipt.inserted.count,
					cancelled: booking.receipt.cancelled.length,
					removed: booking.receipt.removed.count,
					unchanged: booking.receipt.unchanged.count,
					unmatchedCancellations: booking.receipt.unmatchedCancellations,
					updated: booking.receipt.updated.count
				}
			}),
			itinerary_legs: Effect.fnUntraced(function* () {
				const board = itinerary(yield* flights.list, yield* DateTime.now, [])
				const sections = Array.filter(board.sections, part => part.key !== 'past')
				return yield* renderMcp(h =>
					Array.isReadonlyArrayEmpty(sections) ? h.p.children('Nothing ahead') : directory(h, {...board, sections})
				)
			}),
			show_itinerary: () => flights.list.pipe(Effect.zipWith(DateTime.now, legsOf), Effect.map(summaryOf))
		})
	})
)
