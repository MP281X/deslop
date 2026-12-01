import {Array, Boolean, DateTime, Effect, Function, Option, String, pipe} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'

import type {UserId} from '@deslop/runtime/shared/auth'

import {instantOf} from './bookings.ts'
import {FlightId, ImportError, TicketSource, rejectBookingLink} from './contract.ts'
import type {ExtractedFlight, ExtractedFlights, FlightsError, LocalTime, Place, SegmentIssue} from './contract.ts'
import {SavedFlight} from './saved.ts'
import type {PreparedSegment} from './saved.ts'

export type BookingSource = {readonly source: TicketSource; readonly walletPass?: boolean}

// A revised reservation can differ in just the printed seat.
function withoutSeats(text: string, items: ExtractedFlights) {
	return pipe(
		items,
		Array.filter(item => item.document === 'reservation' && Option.isSome(item.confirmation)),
		Array.flatMap(item => Array.getSomes(Array.map(item.travellers, traveller => traveller.seat))),
		Array.filter(seat => Option.isSome(String.match(/^\d{1,3}[A-Z]$/iu)(seat))),
		Array.dedupe,
		Array.reduce(text, (source, seat) => String.replaceAll(new RegExp(`\\b${seat}\\b`, 'giu'), '<seat>')(source))
	)
}

const keysOf = Effect.fnUntraced(function* (user: UserId, booking: BookingSource, items: ExtractedFlights) {
	const digest = yield* Digest.Digest
	const encoder = new TextEncoder()
	function hash(bytes: Uint8Array) {
		return digest.digestHex(Digest.sha256, bytes)
	}
	const content = yield* TicketSource.match(booking.source, {
		image: ticket => hash(ticket.image),
		pdf: ticket => hash(ticket.pdf),
		text: ticket => Effect.succeed(ticket.text)
	})
	const exact = yield* hash(
		encoder.encode(`${user}\0${booking.source._tag}\0${booking.walletPass === true}\0${content}`)
	)
	const seatless = yield* Effect.transposeOption(
		pipe(
			booking.source,
			Option.liftPredicate(TicketSource.isAnyOf(['text'])),
			Option.filter(() => booking.walletPass !== true),
			Option.map(ticket => withoutSeats(ticket.text, items)),
			Option.filter(text => text !== content),
			Option.map(text => hash(encoder.encode(`${user}\0reservation\0${text}`)))
		)
	)
	return {exact, seatless}
})

function travellersOf(item: ExtractedFlight, wallet: boolean, keys: readonly string[]) {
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
					importKeys: keys,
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
	wallet: boolean,
	keys: readonly string[]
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
	const flight = SavedFlight.make({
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
		travellers: travellersOf(item, wallet, keys)
	})
	return {
		flight,
		reservation: !wallet && item.document === 'reservation' && item.status === 'confirmed'
	} satisfies PreparedSegment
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
	user: UserId,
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
		const keys = yield* keysOf(user, booking, items)
		return yield* pipe(
			items,
			Effect.validate((item, index) =>
				resolve(
					airport,
					item,
					index + 1,
					wallet,
					Boolean.match(item.document === 'reservation' && Option.isSome(item.confirmation), {
						onFalse: () => [keys.exact],
						onTrue: () => [keys.exact, ...Option.toArray(keys.seatless)]
					})
				)
			),
			Effect.mapError(segmentsError)
		)
	})
}
