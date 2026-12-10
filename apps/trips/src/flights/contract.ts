import {Duration, Effect, Schema, SchemaGetter, Option, String, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcMember} from '@deslop/runtime/shared/auth'
import {LocalCause} from '@deslop/runtime/shared/cause'
import {DateTimeUtcFromFiniteMillis} from '@deslop/runtime/shared/time'

export type DurationFromMinutes = typeof DurationFromMinutes.Type
export const DurationFromMinutes = pipe(
	Schema.Finite,
	Schema.decodeTo(Schema.Duration, {
		decode: SchemaGetter.transform(Duration.minutes),
		encode: SchemaGetter.transform(Duration.toMinutes)
	})
)

export type PlaceCode = typeof PlaceCode.Type
export const PlaceCode = pipe(Schema.String, Schema.brand('PlaceCode'))
export type ProviderFlightId = typeof ProviderFlightId.Type
export const ProviderFlightId = pipe(Schema.String, Schema.brand('ProviderFlightId'))

export class FlightsError extends Schema.TaggedError<FlightsError>()('FlightsError', {
	cause: LocalCause,
	message: Schema.String
}) {}

export type SegmentIssue = typeof SegmentIssue.Type
const SegmentIssue = Schema.Struct({
	detail: Schema.String,
	field: Schema.Literals(['from', 'to', 'boarding', 'departure', 'arrival']),
	segment: Schema.Int
})

export class ImportError extends Schema.TaggedError<ImportError>()('ImportError', {
	cause: LocalCause,
	issues: Schema.OptionFromOptionalKey(Schema.Array(SegmentIssue)),
	message: Schema.String,
	reason: Schema.Literals(['bare-url', 'no-flight', 'code-only', 'invalid-segments', 'preparation-timeout'])
}) {}

export const bookingInstructions =
	'Copy the booking text, choose an image or PDF, or share a Wallet pass from your iPhone.'
export const bareUrlMessage = 'Use booking text, an image or a PDF instead.'

export const rejectBookingLink = Effect.fn('Flights.rejectBookingLink')(function* (text: string) {
	// A link alone is not a ticket. Keep the text of a confirmation that includes one.
	if (Option.isSome(String.match(String.trim(text), /^https?:\/\/[^\s]+$/iu))) {
		return yield* ImportError.make({
			cause: Option.none(),
			issues: Option.none(),
			message: bareUrlMessage,
			reason: 'bare-url'
		})
	}
})

export const IMAGE_BYTES = 4_000_000

export type TicketSource = typeof TicketSource.Type
export const TicketSource = Schema.TaggedUnion({
	image: {image: Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES))},
	pdf: {pdf: Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES))},
	text: {text: Schema.NonEmptyString.check(Schema.isMaxLength(60_000))}
})

// The picker's metadata rejects an empty file or an oversized PDF early; an image is shrunk before it is sent, so only the bytes read from it must fit.
export const readTicketFile = Effect.fn('Flights.readTicketFile')(function* (
	file: {readonly size: number; readonly type: string},
	read: {
		readonly image: Effect.Effect<Uint8Array, FlightsError>
		readonly imageError: string
		readonly pdf: Effect.Effect<Uint8Array, FlightsError>
	}
) {
	if (file.size === 0 || (file.type === 'application/pdf' && file.size > IMAGE_BYTES)) {
		return yield* FlightsError.make({cause: Option.none(), message: 'Choose an image or PDF up to 4 MB.'})
	}
	if (file.type === 'application/pdf') {
		return yield* Effect.mapError(TicketSource.cases.pdf.makeEffect({pdf: yield* read.pdf}), cause =>
			FlightsError.make({cause: Option.some(cause), message: 'The booking PDF could not be read.'})
		)
	}
	return yield* Effect.mapError(TicketSource.cases.image.makeEffect({image: yield* read.image}), cause =>
		FlightsError.make({cause: Option.some(cause), message: read.imageError})
	)
})

export type FlightId = typeof FlightId.Type
export const FlightId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('FlightId'))

export type DocumentId = typeof DocumentId.Type
export const DocumentId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('DocumentId'))

export type DocumentMime = typeof DocumentMime.Type
export const DocumentMime = Schema.Literals(['application/pdf', 'image/jpeg'])

// One saved ticket file attached to a leg, carried on the board without its bytes.
export type FlightDocument = typeof FlightDocument.Type
export const FlightDocument = Schema.Struct({flightId: FlightId, id: DocumentId, mime: DocumentMime})

// A saved ticket PDF or image fetched on demand when opening the QR or pass.
export type BookingDocument = typeof BookingDocument.Type
export const BookingDocument = Schema.Struct({data: Schema.Uint8Array, id: DocumentId, mime: DocumentMime})

// Coordinates and the time zone never come from the ticket.
export type Place = typeof Place.Type
export const Place = Schema.Struct({
	city: Schema.OptionFromOptionalKey(Schema.String),
	code: Schema.OptionFromOptionalKey(PlaceCode),
	latitude: Schema.OptionFromOptionalKey(Schema.Finite),
	longitude: Schema.OptionFromOptionalKey(Schema.Finite),
	name: Schema.String,
	timeZone: Schema.String
})

export type ReservationStatus = typeof ReservationStatus.Type
// Whether the reservation stands; a cancelled one stays listed so the change is visible.
export const ReservationStatus = Schema.Literals(['confirmed', 'cancelled'])

export type TrackingState = typeof TrackingState.Type
const TrackingState = Schema.Literals([
	'scheduled',
	'departed',
	'airborne',
	'landed',
	'arrived',
	'cancelled',
	'diverted'
])

// A call of a train on its way, at the time it is expected there.
export type Stop = typeof Stop.Type
export const Stop = Schema.Struct({at: DateTimeUtcFromFiniteMillis, name: Schema.String})

// What the flight provider reports; every field is absent until the provider knows it, and each check replaces the whole record.
export type FlightTracking = typeof FlightTracking.Type
export const FlightTracking = Schema.Struct({
	aircraft: Schema.OptionFromOptionalKey(Schema.String),
	arrivalActual: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	arrivalEstimated: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	checkedAt: DateTimeUtcFromFiniteMillis,
	departureActual: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	departureEstimated: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis),
	departureGate: Schema.OptionFromOptionalKey(Schema.String),
	departureTerminal: Schema.OptionFromOptionalKey(Schema.String),
	previousGate: Schema.OptionFromOptionalKey(Schema.String),
	providerId: Schema.OptionFromOptionalKey(ProviderFlightId),
	state: TrackingState,
	// A train's calls between its boarding and alighting stations, as the operator reports them.
	stops: Schema.OptionFromOptionalKey(Schema.Array(Stop)),
	takeoffActual: Schema.OptionFromOptionalKey(DateTimeUtcFromFiniteMillis)
})

// One person on a flight or train under their own reservation, a train's seat after its coach, as "7 9A"; with its code, whether it stands and whether a boarding pass for them was read; a ticket that names nobody, or a flight saved before Trips read names, holds its reservation under no name. The e-ticket number, when a ticket prints it, tells two people of one name apart.
export type Traveller = typeof Traveller.Type
export const Traveller = Schema.Struct({
	boardingGroup: Schema.OptionFromOptionalKey(Schema.String),
	boardingPass: Schema.Boolean,
	confirmation: Schema.OptionFromOptionalKey(Schema.String),
	name: Schema.OptionFromOptionalKey(Schema.String),
	seat: Schema.OptionFromOptionalKey(Schema.String),
	status: ReservationStatus,
	ticket: Schema.OptionFromOptionalKey(Schema.String)
})

// A leg flies or goes by train; a train leg's operator stands where a flight's airline does and its stations where the airports do.
export type Mode = typeof Mode.Type
export const Mode = Schema.Literals(['flight', 'train'])

// One row of `flights`: one service, a flight or train number on a day, with everyone on it; places, travellers and the provider's latest report are values of the flight, kept as JSON. Absent is `Option.none()` in code, NULL in the row and a missing key on the wire.
export class Flight extends Model.Class<Flight>('Flight')({
	airline: Schema.String,
	airlineCode: Schema.String,
	arrives: Schema.DateTimeUtcFromMillis,
	boardingAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	departs: Schema.DateTimeUtcFromMillis,
	from: Model.JsonFromString(Place),
	id: FlightId,
	live: Model.FieldOption(Model.JsonFromString(FlightTracking)),
	mode: Mode,
	number: Schema.String,
	to: Model.JsonFromString(Place),
	travellers: Model.JsonFromString(Schema.Array(Traveller))
}) {
	static readonly table = 'flights'
}

// One row of `documents`: the original PDF or image bytes of a saved ticket.
export class StoredDocument extends Model.Class<StoredDocument>('StoredDocument')({
	addedAt: Schema.DateTimeUtcFromMillis,
	data: Schema.Uint8Array,
	id: DocumentId,
	mime: DocumentMime
}) {
	static readonly table = 'documents'
}

// One row of `flight_documents`: links a saved leg to one of its ticket files.
export class FlightDocumentLink extends Model.Class<FlightDocumentLink>('FlightDocumentLink')({
	documentId: DocumentId,
	flightId: FlightId
}) {
	static readonly table = 'flight_documents'
}

// Where the day stands: at the gate, boarding, away from the gate before takeoff, in the air, and landed at its end.
export type FlightPhase = typeof FlightPhase.Type
export const FlightPhase = Schema.Literals([
	'gate',
	'boarding',
	'taxiing',
	'airborne',
	'landed',
	'cancelled',
	'diverted'
])

// The day's bar: the gate, boarding and the flight.
export type Segment = typeof Segment.Type
export const Segment = Schema.Literals([0, 1, 2, 3])

export type FlightList = readonly Flight[]

export type Board = typeof Board.Type
export const Board = Schema.Struct({documents: Schema.Array(FlightDocument), flights: Schema.Array(Flight.json)})

export type BoardCut = typeof BoardCut.Type
const BoardCut = Schema.Struct({epoch: Schema.String, revision: Schema.Int})

export type ReadBoard = typeof ReadBoard.Type
export const ReadBoard = Schema.Struct({...Board.fields, cut: Schema.OptionFromOptionalKey(BoardCut)})

export type BoardEvent = typeof BoardEvent.Type
const BoardEvent = Schema.Struct({
	cut: BoardCut,
	documents: Schema.Struct({removed: Schema.Array(FlightDocument), upserted: Schema.Array(FlightDocument)}),
	flights: Schema.Struct({removed: Schema.Array(FlightId), upserted: Schema.Array(Flight.json)}),
	reset: Schema.Boolean
})

type FlightChanges = typeof FlightChanges.Type
const FlightChanges = Schema.Struct({count: Schema.Int, ids: Schema.Array(FlightId)})

export type ImportChannel = typeof ImportChannel.Type
export const ImportChannel = Schema.Literals(['foreground', 'share'])

export type ImportReceipt = typeof ImportReceipt.Type
export const ImportReceipt = Schema.Struct({
	cancelled: Schema.Array(FlightId),
	inserted: FlightChanges,
	removed: FlightChanges,
	unchanged: FlightChanges,
	unmatchedCancellations: Schema.Int,
	updated: FlightChanges
})

export type BookingImport = typeof BookingImport.Type
export const BookingImport = Schema.Struct({
	cut: BoardCut,
	documents: Schema.Array(FlightDocument),
	receipt: ImportReceipt,
	upserted: Schema.Array(Flight.json)
})

// Times as the ticket prints them: local "2026-10-28T16:40", or with an offset when the source gives one.
export type LocalTime = typeof LocalTime.Type
export const LocalTime = pipe(
	Schema.String,
	Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/u)),
	Schema.annotate({description: 'ISO date and time, local to the place unless the source gives an offset'})
)

export type TripNumber = typeof TripNumber.Type
export const TripNumber = Schema.String.check(Schema.isPattern(/^\d+$/u))

export type Short = typeof Short.Type
// What a ticket prints in a few words, bounded so a misread field cannot outgrow the Live Activity's 4 KB update.
export const Short = Schema.String.check(Schema.isMaxLength(40))
export type Name = typeof Name.Type
export const Name = Schema.String.check(Schema.isMaxLength(120))

export type ExtractedFlight = typeof ExtractedFlight.Type
export const ExtractedFlight = Schema.Struct({
	airlineCode: Short.annotate({description: 'IATA airline designator, such as BA or FR'}),
	airlineName: Name,
	arrival: LocalTime,
	boarding: Schema.OptionFromOptionalKey(LocalTime),
	confirmation: Schema.OptionFromOptionalKey(Short),
	departure: LocalTime,
	document: Schema.Literals(['reservation', 'boarding-pass', 'cancellation']),
	flightNumber: TripNumber.annotate({description: 'Digits only, such as 553'}),
	from: Short.annotate({description: 'IATA airport code'}),
	status: ReservationStatus,
	to: Short.annotate({description: 'IATA airport code'}),
	travellers: Schema.Array(
		Schema.Struct({
			boardingGroup: Schema.OptionFromOptionalKey(Short),
			boardingPass: Schema.Boolean.annotate({
				description: 'Positive boarding-pass evidence specifically for this passenger and segment'
			}),
			name: Name.annotate({description: 'Given names then family name, without titles, such as Matteo Rossi'}),
			seat: Schema.OptionFromOptionalKey(Short),
			ticket: Schema.OptionFromOptionalKey(
				Short.annotate({description: "The passenger's e-ticket number, such as 125 2345678901"})
			)
		})
	).annotate({description: 'Every passenger the text names for this flight'})
})

export type ExtractedFlights = typeof ExtractedFlights.Type
export const ExtractedFlights = Schema.Array(ExtractedFlight)

type Station = typeof Station.Type
const Station = Schema.Struct({
	city: Name,
	code: Short.annotate({description: "The station's Italian province code, such as MI, BO, RM, FI or NA"}),
	name: Name.annotate({description: 'The station as printed, such as Milano Centrale or Roma Termini'})
})

export type ExtractedTrain = typeof ExtractedTrain.Type
export const ExtractedTrain = Schema.Struct({
	arrival: LocalTime,
	category: Short.annotate({description: 'FR, FA, FB, IC, ICN, RV or R for Trenitalia, Italo for Italo'}),
	confirmation: Schema.OptionFromOptionalKey(Short),
	departure: LocalTime,
	from: Station,
	operator: Schema.Literals(['Trenitalia', 'Italo']),
	status: ReservationStatus,
	to: Station,
	trainNumber: TripNumber.annotate({description: 'Digits only, such as 9611'}),
	travellers: Schema.Array(
		Schema.Struct({
			coach: Schema.OptionFromOptionalKey(Short),
			name: Name.annotate({description: 'Given names then family name, without titles'}),
			seat: Schema.OptionFromOptionalKey(Short)
		})
	)
})

export type FlightExtraction = typeof FlightExtraction.Type
export const FlightExtraction = Schema.Struct({
	// A train booking that prints no leg it can be tracked by, such as a reminder with only its booking code.
	codeOnly: Schema.Boolean,
	flights: ExtractedFlights,
	trains: Schema.Array(ExtractedTrain)
})

// What migration 0005 reads of a flight saved when each ticket was a row of its own.
export type LegacyFlight = typeof LegacyFlight.Type
export const LegacyFlight = Schema.Struct({
	airlineCode: Schema.String,
	departs: Schema.DateTimeUtcFromMillis,
	id: Schema.String,
	number: Schema.String,
	origin: Schema.String,
	timeZone: Schema.String
})

export type Airport = typeof Airport.Type
export const Airport = Schema.Struct({
	city: Schema.String,
	iata: PlaceCode,
	icao: Schema.String,
	lat: Schema.Finite,
	lon: Schema.Finite,
	name: Schema.String,
	tz: Schema.String
})

export const FlightsRpcs = RpcGroup.make(
	Rpc.make('flights.document', {
		error: FlightsError,
		payload: Schema.Struct({id: DocumentId}),
		success: BookingDocument
	}),
	Rpc.make('flights.events', {error: FlightsError, stream: true, success: BoardEvent}),
	Rpc.make('flights.save', {
		error: Schema.Union([FlightsError, ImportError]),
		payload: TicketSource,
		success: BookingImport
	}),
	Rpc.make('flights.remove', {error: FlightsError, payload: Schema.Struct({id: FlightId}), success: Schema.Boolean})
).middleware(RpcMember)
