import {Array, DateTime, Duration, Effect, HashMap, Option, Schema, Struct, Tuple, pipe} from 'effect'

import {Tool} from 'effect/ai'

import {clockIn, inZone, spanOf} from '@deslop/components/format'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'

import {comingOf, feederOf} from '#connections/shared.ts'
import {tripOf} from '#home/screen.ts'
import {tripAnswer} from '#home/web.ts'
import {itinerary} from '#itinerary/screen.ts'
import {changeWords, postMove, troubleOf} from '#itinerary/shared.ts'
import {delayOf, divertedOf, landingDelayOf} from '#journey/shared.ts'
import {RidesError, Mode} from '#rides/contract.ts'
import type {Ride, RideList} from '#rides/contract.ts'
import {Rides} from '#rides/server.ts'
import {airborneReportExpired, arrived, cancelledOf, departureOf, gateAt, postOf, routeOf} from '#rides/shared.ts'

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
	failure: RidesError,
	parameters: Tool.EmptyParams,
	success: Summary
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const itineraryTools = viewed(showItinerary, {title: 'Itinerary'})

// A leg that landed, or whose last report in the air ran out, is behind the traveller, as the view counts it.
function behind(ride: Ride, now: DateTime.Utc) {
	return arrived(ride, now) || airborneReportExpired(ride, now)
}

// Each coming leg with what moved from the plan as booked, in the words the phone uses.
export function legsOf(rides: RideList, now: DateTime.Utc) {
	// The board's own legs, so the model reads the platform and lateness in the words the screens show.
	const shown = HashMap.fromIterable(
		pipe(
			itinerary(rides, now).days,
			Array.filter(day => !day.lost),
			Array.flatMap(day => Array.map(day.legs, leg => Tuple.make(leg.id, leg)))
		)
	)
	return pipe(
		comingOf(rides, now),
		Array.filter(ride => HashMap.has(shown, ride.id) && !behind(ride, now)),
		Array.map(ride => {
			const leg = HashMap.get(shown, ride.id)
			const going = !arrived(ride, now)
			const gate = gateAt(ride, now)
			const delay = delayOf(ride)
			const landing = landingDelayOf(ride)
			return SummaryLeg.make({
				changes: Array.getSomes([
					Option.map(troubleOf(ride, now), Struct.get('reason')),
					Option.liftPredicate(
						`Leaves ${spanOf(Duration.minutes(delay))} late`,
						() => going && !cancelledOf(ride) && delay >= 5
					),
					Option.liftPredicate(`Leaves ${spanOf(Duration.minutes(-delay))} early`, () => going && delay <= -5),
					Option.liftPredicate(
						`Arrives ${spanOf(Duration.minutes(landing))} late`,
						() => !cancelledOf(ride) && !divertedOf(ride) && landing >= 15 && delay < 5
					),
					Option.flatMap(gate.previous, previous =>
						Option.map(gate.current, current => postMove(postOf(ride), previous, current))
					),
					pipe(
						feederOf(ride, rides),
						Option.map(feeder => changeWords(feeder, ride)),
						Option.filter(Struct.get('tight')),
						Option.map(words => Array.join(Array.getSomes([Option.some(words.label), words.was]), ', '))
					)
				]),
				date: inZone(DateTime.makeZonedUnsafe(departureOf(ride), {timeZone: ride.from.timeZone}), 'weekday'),
				departs: clockIn(departureOf(ride), ride.from.timeZone),
				late: Option.flatMap(leg, Struct.get('lateText')),
				mode: ride.mode,
				platform: Option.flatMap(leg, found =>
					Option.map(found.gate, post =>
						Option.match(post.previous, {
							onNone: () => `${post.label} ${post.value}`,
							onSome: previous => postMove(post.label, previous, post.value)
						})
					)
				),
				route: routeOf(ride)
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
	Effect.map(Rides, rides =>
		itineraryTools.of({
			show_itinerary: () => rides.list.pipe(Effect.zipWith(DateTime.now, legsOf), Effect.map(summaryOf)),
			// The next trip alone: the time left and a line per leg, read-only and without a code or a name.
			show_itinerary_view: Effect.fnUntraced(function* () {
				const now = yield* DateTime.now
				const trip = pipe(
					itinerary(yield* rides.list, now).next,
					Option.filter(Struct.get('coming')),
					Option.map(day => tripOf(day, now))
				)
				return yield* renderMcp(h => tripAnswer(h, trip))
			})
		})
	)
)
