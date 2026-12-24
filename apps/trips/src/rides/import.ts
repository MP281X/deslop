import {Number, Array, DateTime, Effect, Function, Option, Predicate, Schema, String, Struct, pipe} from 'effect'

import {SecureRandom} from 'effect/crypto'

import {instantOf} from './bookings.ts'
import {
	Ride,
	RideExtraction,
	RideId,
	absent,
	RidesError,
	Place,
	PlaceCode,
	Reservation,
	TicketSource
} from './contract.ts'
import type {DocumentMime, ExtractedBus, ExtractedFlight, ExtractedTrain, ImportError, LocalTime} from './contract.ts'

// Italian trains run on Rome's clock.
const ROME = 'Europe/Rome'

// A ticket the AI reads, or a Wallet pass whose issuer typed its flight. A booking read from a Wallet pass keeps the pass itself as its ticket.
export type BookingSource = typeof BookingSource.Type
export const BookingSource = Schema.TaggedUnion({
	read: {
		caption: absent(Schema.String),
		pass: absent(Schema.Uint8Array),
		source: TicketSource,
		walletPass: Schema.Boolean
	},
	typed: {extraction: RideExtraction, pass: absent(Schema.Uint8Array)}
})

function refuse(segment: number, detail: string) {
	return RidesError.make({message: `Segment ${segment}: ${detail} No segments were saved.`})
}

// A printed time in its own place's zone.
function timeAt(segment: number) {
	return (field: string, time: LocalTime, place: Place) =>
		pipe(
			DateTime.zoneMakeNamed(place.timeZone),
			Option.flatMap(() => instantOf(time, Option.some(place.timeZone))),
			Effect.fromOption,
			Effect.mapError(() => refuse(segment, `The ${field} time could not be read.`))
		)
}

// Resolve each field in its own airport's zone and check the resulting instants, not the printed clock times.
const resolve = Effect.fnUntraced(function* (
	airport: (code: string) => Effect.Effect<Place, RidesError | ImportError>,
	item: ExtractedFlight,
	segment: number,
	options: {readonly wallet: boolean}
) {
	const at = timeAt(segment)
	// Only a code the list lacks is the ticket's; a list that could not be read is not.
	function placeOf(field: string, code: string) {
		return Effect.catchTag(airport(code), 'RidesError', () =>
			Effect.fail(refuse(segment, `The ${field} airport could not be read.`))
		)
	}
	const from = yield* placeOf('departure', item.from)
	const to = yield* placeOf('arrival', item.to)
	const departs = yield* at('departure', item.departure, from)
	const arrives = yield* at('arrival', item.arrival, to)
	if (!DateTime.isLessThan(departs, arrives)) {
		return yield* refuse(segment, 'Arrival must be after departure.')
	}
	const boardingAt = yield* Effect.transposeOption(
		Option.map(item.boarding, boarding => at('boarding', boarding, from))
	)
	if (Option.exists(boardingAt, boarding => DateTime.isGreaterThan(boarding, departs))) {
		return yield* refuse(segment, 'Boarding must be at or before departure.')
	}
	const boardingPass = item.document === 'boarding-pass' || options.wallet
	return Ride.make({
		airline: item.airlineName,
		airlineCode: item.airlineCode,
		arrives,
		boardingAt,
		departs,
		from,
		id: RideId.make(yield* SecureRandom.SecureRandom.use(random => random.uuidV4())),
		live: Option.none(),
		mode: 'flight',
		number: item.flightNumber,
		reservation: Reservation.make({
			...Struct.pick(item, ['boardingGroup', 'confirmation', 'seat', 'status', 'ticket']),
			boardingPass,
			seatOnPass: pipe(
				item.seat,
				Option.filter(() => boardingPass),
				Option.as(true as const)
			)
		}),
		to
	})
})

// A station is told by its name, its city and its province code.
function stationOf(station: ExtractedTrain['from']) {
	return Place.make({
		city: Option.some(station.city),
		code: Option.some(PlaceCode.make(String.toUpperCase(station.code))),
		name: station.name,
		timeZone: ROME
	})
}

function busStop(stop: ExtractedBus['from']) {
	return Place.make(Struct.assign(stop, {city: Option.some(stop.city), longitude: Option.none()}))
}

const resolveGround = Effect.fnUntraced(function* (item: ExtractedTrain | ExtractedBus, segment: number) {
	const service = Predicate.hasProperty(item, 'operator')
		? {
				airline: item.operator,
				airlineCode: item.category,
				from: stationOf(item.from),
				mode: 'train' as const,
				number: item.trainNumber,
				to: stationOf(item.to)
			}
		: {
				airline: 'FlixBus',
				airlineCode: 'FlixBus',
				from: busStop(item.from),
				mode: 'bus' as const,
				number: Option.getOrElse(item.line, Function.constant('')),
				to: busStop(item.to)
			}
	const at = timeAt(segment)
	const departs = yield* at('departure', item.departure, service.from)
	const arrives = yield* at('arrival', item.arrival, service.to)
	if (!DateTime.isLessThan(departs, arrives)) {
		return yield* refuse(segment, 'Arrival must be after departure.')
	}
	return Ride.make({
		...service,
		arrives,
		boardingAt: Option.none(),
		departs,
		id: RideId.make(yield* SecureRandom.SecureRandom.use(random => random.uuidV4())),
		live: Option.none(),
		reservation: Reservation.make({
			...Struct.pick(item, ['confirmation', 'seat', 'status']),
			boardingPass: false,
			// A coach printed without a seat stays a coach, never read as a seat.
			coach: Predicate.hasProperty(item, 'operator') ? item.coach : Option.none(),
			seatOnPass: Option.none()
		})
	})
})

export type TicketAttachment = {readonly data: Uint8Array; readonly mime: DocumentMime}

function attachmentOf(booking: BookingSource) {
	if (!BookingSource.isAnyOf(['read'])(booking) || Option.isSome(booking.pass)) {
		return Option.map(
			booking.pass,
			pass => ({data: pass, mime: 'application/vnd.apple.pkpass'}) satisfies TicketAttachment
		)
	}
	return TicketSource.match(booking.source, {
		image: found => Option.some<TicketAttachment>({data: found.image, mime: 'image/jpeg'}),
		pdf: found => Option.some<TicketAttachment>({data: found.pdf, mime: 'application/pdf'}),
		text: () => Option.none<TicketAttachment>()
	})
}

export const prepare = Effect.fn('Import.prepare')(function* <E, R>(
	input: Effect.Effect<BookingSource, E, R>,
	read: (input: typeof BookingSource.cases.read.Type) => Effect.Effect<RideExtraction, RidesError | ImportError>,
	airport: (code: string) => Effect.Effect<Place, RidesError | ImportError>
) {
	const booking = yield* input
	const attachment = attachmentOf(booking)
	const none = RidesError.make({
		message: 'No dated flight, train or FlixBus found. Share the ticket PDF or the whole confirmation.'
	})
	const extraction = yield* BookingSource.match(booking, {
		read: ticket =>
			// A link alone holds no ticket and may sign its holder in, so the AI never sees it.
			TicketSource.isAnyOf(['text'])(ticket.source) &&
			Option.isSome(String.match(String.trim(ticket.source.text), /^https?:\/\/\S+$/iu))
				? Effect.fail(none)
				: read(ticket),
		typed: typed => Effect.succeed(typed.extraction)
	})
	const items = extraction.flights
	const ground = [...extraction.trains, ...extraction.buses]
	if (Array.isReadonlyArrayEmpty(items) && Array.isReadonlyArrayEmpty(ground)) {
		return yield* none
	}
	// A parsed boarding-pass archive is a pass for its sole segment without the model inferring evidence.
	const wallet = BookingSource.isAnyOf(['read'])(booking) && booking.walletPass && items.length === 1
	return {
		attachment,
		// The first segment that can't be read refuses the ticket.
		rides: yield* Effect.all(
			[
				...Array.map(items, (item, index) => resolve(airport, item, Number.increment(index), {wallet})),
				...Array.map(ground, (item, index) => resolveGround(item, Number.increment(items.length + index)))
			],
			{concurrency: 1}
		)
	}
})
