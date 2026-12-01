import {Array, DateTime, Effect, Function, Option, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'

import {instantOf} from './bookings.ts'
import {FlightId, ImportError, TicketSource, rejectBookingLink} from './contract.ts'
import type {ExtractedFlight, ExtractedFlights, FlightsError, LocalTime, Place, SegmentIssue} from './contract.ts'
import {SavedFlight} from './saved.ts'

export type BookingSource = {readonly source: TicketSource; readonly walletPass?: boolean}

function travellersOf(item: ExtractedFlight, wallet: boolean) {
	const reservation = {confirmation: item.confirmation, status: item.status}
	return Array.match(item.travellers, {
		onEmpty: () => [
			{
				...reservation,
				boardingGroup: Option.none(),
				boardingPass: false,
				name: Option.none(),
				seat: Option.none(),
				ticket: Option.none()
			}
		],
		onNonEmpty: travellers =>
			Array.map(travellers, traveller => {
				const boardingPass = traveller.boardingPass || (wallet && travellers.length === 1)
				return {
					...traveller,
					...reservation,
					boardingPass,
					name: Option.some(traveller.name),
					...(boardingPass && Option.isSome(traveller.seat) && {seatOnPass: true as const})
				}
			})
	})
}

// Resolve each field in its own airport's zone and check the resulting instants, not the printed clock times.
const resolve = Effect.fnUntraced(function* (
	airport: (code: string) => Effect.Effect<Place, FlightsError>,
	item: ExtractedFlight,
	segment: number,
	wallet: boolean
) {
	function issue(field: SegmentIssue['field'], detail: string) {
		return {detail, field, segment} satisfies SegmentIssue
	}
	function at(field: SegmentIssue['field'], time: LocalTime, place: Place) {
		return pipe(
			instantOf(time, Option.some(place.timeZone)),
			Effect.fromOption,
			Effect.mapError(() => issue(field, `The ${field} time could not be read.`))
		)
	}
	const from = yield* Effect.mapError(airport(item.from), () =>
		issue('from', 'The departure airport could not be read.')
	)
	const to = yield* Effect.mapError(airport(item.to), () => issue('to', 'The arrival airport could not be read.'))
	const departs = yield* at('departure', item.departure, from)
	const arrives = yield* at('arrival', item.arrival, to)
	if (!DateTime.isLessThan(departs, arrives)) {
		return yield* Effect.fail(issue('arrival', 'Arrival must be after departure.'))
	}
	const boardingAt = yield* Effect.transposeOption(
		Option.map(item.boarding, boarding => at('boarding', boarding, from))
	)
	if (Option.exists(boardingAt, boarding => DateTime.isGreaterThan(boarding, departs))) {
		return yield* Effect.fail(issue('boarding', 'Boarding must be at or before departure.'))
	}
	return SavedFlight.make({
		airline: item.airlineName,
		airlineCode: item.airlineCode,
		arrives,
		boardingAt,
		departs,
		from,
		id: FlightId.make(yield* SecureRandom.SecureRandom.use(random => random.uuidV4())),
		live: Option.none(),
		number: item.flightNumber,
		to,
		travellers: travellersOf(item, wallet)
	})
})

function segmentsError(issues: readonly SegmentIssue[]) {
	const details = pipe(
		issues,
		Array.take(3),
		Array.map(issue => `Segment ${issue.segment}: ${issue.detail}`),
		Array.join(' ')
	)
	const more = pipe(
		` (${issues.length} segments need attention.)`,
		Option.liftPredicate(() => issues.length > 3),
		Option.getOrElse(Function.constant(''))
	)
	return ImportError.make({
		cause: issues,
		issues,
		message: `${details}${more} No segments were saved.`,
		reason: 'invalid-segments'
	})
}

export function prepare<E, R>(
	input: Effect.Effect<BookingSource, E, R>,
	read: (input: BookingSource) => Effect.Effect<ExtractedFlights, FlightsError>,
	airport: (code: string) => Effect.Effect<Place, FlightsError>
) {
	return Effect.gen(function* () {
		const booking = yield* input
		if (TicketSource.isAnyOf(['text'])(booking.source)) yield* rejectBookingLink(booking.source.text)
		const items = yield* read(booking)
		if (Array.isReadonlyArrayEmpty(items)) {
			return yield* ImportError.make({
				message: 'No flight found. Copy a confirmation or boarding pass and try again.',
				reason: 'no-flight'
			})
		}
		// A parsed boarding-pass archive can identify its sole traveller and segment without the model inferring evidence.
		const wallet = booking.walletPass === true && items.length === 1
		return yield* pipe(
			items,
			Effect.validate((item, index) => resolve(airport, item, index + 1, wallet)),
			Effect.mapError(segmentsError)
		)
	})
}
