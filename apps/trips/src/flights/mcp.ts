import {Array, DateTime, Effect, Option, Record, Schema, pipe} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {clockIn} from '@deslop/components/format'
import {appOnly, appView} from '@deslop/runtime/server/mcp-app'
import {CurrentUser} from '@deslop/runtime/shared/auth'

import {FlightsError, Mode, ImportError, ImportId, TicketSource} from './contract.ts'
import type {FlightList} from './contract.ts'
import {BookingSource} from './import.ts'
import {ITINERARY} from './mcp-app.ts'
import {Flights} from './server.ts'
import {arrivalClockOf, arrived, cancelledOf, departureOf, gateAt, postOf, routeOf, titleOf} from './shared.ts'

import {comingOf, feederOf} from '#connections/shared.ts'
import {changeWords, departureTimes, troubleOf} from '#itinerary/shared.ts'
import {delayOf, landingDelayOf} from '#journey/shared.ts'

// The model reads at most this many changed legs; the page lists every coming one.
const CHANGES = 8

type Status = typeof Status.Type
const Status = Schema.Literals(['ok', 'warning', 'error'])

// A leg as the page draws it: where, when and what changed, never who travels, their seats, codes, tickets or documents.
export type Leg = typeof Leg.Type
const Leg = Schema.Struct({
	arrives: Schema.String,
	changes: Schema.Array(Schema.String),
	date: Schema.String,
	departs: Schema.String,
	mode: Mode,
	number: Schema.String,
	route: Schema.String,
	status: Status,
	was: Schema.OptionFromOptionalKey(Schema.String)
})

type Change = typeof Change.Type
const Change = Schema.Struct({changes: Schema.Array(Schema.String), date: Schema.String, route: Schema.String})

type Summary = typeof Summary.Type
const Summary = Schema.Struct({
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
		success: Schema.Struct({days: Schema.Array(Schema.Struct({legs: Schema.Array(Leg), title: Schema.String}))})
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
		const trouble = troubleOf(flight, now)
		const changes = Array.getSomes([
			Option.map(trouble, problem => problem.reason),
			Option.liftPredicate(`Leaves ${delay} min late`, () => going && !cancelledOf(flight) && delay >= 5),
			Option.liftPredicate(`Leaves ${-delay} min early`, () => going && delay <= -5),
			Option.liftPredicate(`Arrives ${landing} min late`, () => !cancelledOf(flight) && landing >= 15 && delay < 5),
			Option.flatMap(gate.previous, previous =>
				Option.map(gate.current, current => `${postOf(flight)} moved from ${previous} to ${current}`)
			),
			pipe(
				feederOf(flight, flights),
				Option.map(feeder => changeWords(feeder, flight)),
				Option.filter(words => words.tight),
				Option.map(words => Array.join(Array.getSomes([Option.some(words.label), words.was]), ', '))
			)
		])
		return {
			arrives: arrivalClockOf(flight),
			changes,
			date: DateTime.format(departureOf(flight), {
				day: 'numeric',
				locale: 'en-GB',
				month: 'short',
				timeZone: flight.from.timeZone,
				weekday: 'short'
			}),
			departs: clockIn(departureOf(flight), flight.from.timeZone),
			mode: flight.mode,
			number: titleOf(flight),
			route: routeOf(flight),
			status: Option.match(trouble, {
				onNone: () => (Array.isReadonlyArrayNonEmpty(changes) ? ('warning' as const) : ('ok' as const)),
				onSome: problem => problem.status
			}),
			was: departureTimes(flight).was
		} satisfies Leg
	})
}

export function summaryOf(legs: readonly Leg[]) {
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
			itinerary_legs: () =>
				flights.list.pipe(
					Effect.zipWith(DateTime.now, legsOf),
					Effect.map(found => ({
						days: pipe(
							Array.groupBy(found, leg => leg.date),
							Record.toEntries,
							Array.map(day => ({legs: day[1], title: day[0]}))
						)
					}))
				),
			show_itinerary: () => flights.list.pipe(Effect.zipWith(DateTime.now, legsOf), Effect.map(summaryOf))
		})
	})
)
