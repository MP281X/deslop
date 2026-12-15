import {
	Number,
	Array,
	DateTime,
	Effect,
	Function,
	Option,
	Predicate,
	Result,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {SecureRandom} from 'effect/crypto'

import {instantOf} from './bookings.ts'
import {
	FlightExtraction,
	FlightId,
	absent,
	ImportError,
	Place,
	PlaceCode,
	SegmentIssue,
	TicketSource,
	rejectBookingLink
} from './contract.ts'
import type {DocumentMime, ExtractedBus, ExtractedFlight, ExtractedTrain, FlightsError, LocalTime} from './contract.ts'
import {SavedFlight, SavedTraveller} from './saved.ts'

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
	typed: {extraction: FlightExtraction, pass: absent(Schema.Uint8Array)}
})

// Resolve each field in its own airport's zone and check the resulting instants, not the printed clock times.
const resolve = Effect.fnUntraced(function* (
	airport: (code: string) => Effect.Effect<Place, FlightsError | ImportError>,
	item: ExtractedFlight,
	segment: number,
	options: {readonly wallet: boolean}
) {
	function issue(field: SegmentIssue['field'], detail: string) {
		return SegmentIssue.make({detail, field, segment})
	}
	function at(field: SegmentIssue['field'], time: LocalTime, place: Place) {
		return pipe(
			instantOf(time, Option.some(place.timeZone)),
			Effect.fromOption,
			Effect.mapError(() => issue(field, `The ${field} time could not be read.`))
		)
	}
	// Only an airport the list lacks is the segment's issue; a list that could not be read stops the import as it is.
	const from = yield* Effect.catchTag(airport(item.from), 'FlightsError', () =>
		Effect.fail(issue('from', 'The departure airport could not be read.'))
	)
	const to = yield* Effect.catchTag(airport(item.to), 'FlightsError', () =>
		Effect.fail(issue('to', 'The arrival airport could not be read.'))
	)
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
	const reservation = {confirmation: item.confirmation, status: item.status}
	return SavedFlight.make({
		airline: item.airlineName,
		airlineCode: item.airlineCode,
		arrives,
		boardingAt,
		departs,
		from,
		id: FlightId.make(yield* SecureRandom.SecureRandom.use(random => random.uuidV4())),
		live: Option.none(),
		mode: 'flight',
		number: item.flightNumber,
		to,
		travellers: Array.match(item.travellers, {
			onEmpty: () => [
				SavedTraveller.make({
					...reservation,
					boardingGroup: Option.none(),
					boardingPass: false,
					coach: Option.none(),
					name: Option.none(),
					seat: Option.none(),
					seatOnPass: Option.none(),
					ticket: Option.none()
				})
			],
			onNonEmpty: travellers =>
				Array.map(travellers, traveller => {
					const boardingPass = traveller.boardingPass || (options.wallet && travellers.length === 1)
					return SavedTraveller.make({
						...traveller,
						...reservation,
						boardingPass,
						coach: Option.none(),
						name: Option.some(traveller.name),
						seatOnPass: boardingPass && Option.isSome(traveller.seat) ? Option.some(true as const) : Option.none()
					})
				})
		})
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
	function at(field: SegmentIssue['field'], time: LocalTime, place: Place) {
		return pipe(
			DateTime.zoneMakeNamed(place.timeZone),
			Option.flatMap(zone => instantOf(time, Option.some(zone.id))),
			Effect.fromOption,
			Effect.mapError(() => SegmentIssue.make({detail: `The ${field} time or zone could not be read.`, field, segment}))
		)
	}
	const departs = yield* at('departure', item.departure, service.from)
	const arrives = yield* at('arrival', item.arrival, service.to)
	if (!DateTime.isLessThan(departs, arrives)) {
		return yield* Effect.fail(
			SegmentIssue.make({detail: 'Arrival must be after departure.', field: 'arrival', segment})
		)
	}
	const held = {
		boardingGroup: Option.none(),
		boardingPass: false,
		confirmation: item.confirmation,
		seatOnPass: Option.none(),
		status: item.status,
		ticket: Option.none()
	}
	// A coach printed without a seat stays a coach, never read as a seat.
	const passengers = Predicate.hasProperty(item, 'operator')
		? Array.map(item.travellers, traveller => ({
				coach: traveller.coach,
				name: Option.some(traveller.name),
				seat: traveller.seat
			}))
		: Array.map(item.travellers, traveller => ({...traveller, coach: Option.none<string>()}))
	return SavedFlight.make({
		...service,
		arrives,
		boardingAt: Option.none(),
		departs,
		id: FlightId.make(yield* SecureRandom.SecureRandom.use(random => random.uuidV4())),
		live: Option.none(),
		travellers: Array.match(passengers, {
			onEmpty: () => [SavedTraveller.make({...held, coach: Option.none(), name: Option.none(), seat: Option.none()})],
			onNonEmpty: travellers => Array.map(travellers, traveller => SavedTraveller.make({...held, ...traveller}))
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
	read: (input: typeof BookingSource.cases.read.Type) => Effect.Effect<FlightExtraction, FlightsError | ImportError>,
	airport: (code: string) => Effect.Effect<Place, FlightsError | ImportError>
) {
	const booking = yield* input
	const attachment = attachmentOf(booking)
	const extraction = yield* BookingSource.match(booking, {
		read: Effect.fnUntraced(function* (ticket) {
			if (TicketSource.isAnyOf(['text'])(ticket.source)) yield* rejectBookingLink(ticket.source.text)
			return yield* read(ticket)
		}),
		typed: typed => Effect.succeed(typed.extraction)
	})
	const items = extraction.flights
	const ground = [...extraction.trains, ...extraction.buses]
	if (Array.isReadonlyArrayEmpty(items) && Array.isReadonlyArrayEmpty(ground)) {
		if (extraction.codeOnly) {
			return yield* ImportError.make({
				issues: Option.none(),
				message: 'This message has only the booking code, without a dated journey. Share the ticket PDF.',
				reason: 'code-only'
			})
		}
		return yield* ImportError.make({
			issues: Option.none(),
			message: 'No flight, train or FlixBus found. Copy a confirmation, ticket or boarding pass and try again.',
			reason: 'no-flight'
		})
	}
	// A parsed boarding-pass archive can identify its sole traveller and segment without the model inferring evidence.
	const wallet = BookingSource.isAnyOf(['read'])(booking) && booking.walletPass && items.length === 1
	return {
		attachment,
		flights: yield* pipe(
			[
				...Array.map(items, (item, index) => resolve(airport, item, Number.increment(index), {wallet})),
				...Array.map(ground, (item, index) => resolveGround(item, Number.increment(items.length + index)))
			],
			Effect.validate(Function.identity),
			Effect.mapError((failures: readonly (SegmentIssue | ImportError)[]) => {
				const [stopped, issues] = Array.partition(failures, failure =>
					Predicate.isTagged(failure, 'ImportError') ? Result.succeed(failure) : Result.fail(failure)
				)
				if (Array.isReadonlyArrayNonEmpty(stopped)) return Array.headNonEmpty(stopped)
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
					cause: Option.some(issues),
					issues: Option.some(issues),
					message: `${details}${more} No segments were saved.`,
					reason: 'invalid-segments'
				})
			})
		)
	}
})

// A failure of Trips or a service it needs, never of the ticket, so the same ticket is worth sending again.
export function retryable(error: ImportError) {
	return error.reason === 'preparation-timeout' || error.reason === 'outage'
}

export function importOutage(message: string, cause: unknown) {
	return ImportError.make({cause: Option.some(cause), issues: Option.none(), message, reason: 'outage'})
}
