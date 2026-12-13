import {Duration, Effect, Schema, SchemaGetter, Option, String, pipe} from 'effect'

import {Rpc, RpcGroup} from 'effect/rpc'
import {Model} from 'effect/schema'

import {RpcMember, UserId} from '@deslop/runtime/shared/auth'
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
	reason: Schema.Literals(['bare-url', 'no-flight', 'code-only', 'invalid-segments', 'preparation-timeout', 'outage'])
}) {}

export const bookingInstructions = 'Choose or drop a booking image, PDF or Wallet pass, or paste its text.'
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

// A Wallet pass chosen on the web, sent whole for the server's pass reader, as a pass shared from the iPhone is.
export type WalletUpload = typeof WalletUpload.Type
export const WalletUpload = Schema.TaggedStruct('pass', {
	pass: Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES))
})

export type BookingUpload = typeof BookingUpload.Type
export const BookingUpload = Schema.Union([TicketSource, WalletUpload])

export type FlightId = typeof FlightId.Type
export const FlightId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('FlightId'))

export type DocumentId = typeof DocumentId.Type
export const DocumentId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('DocumentId'))

export type DocumentMime = typeof DocumentMime.Type
export const DocumentMime = Schema.Literals(['application/pdf', 'image/jpeg'])

// One saved ticket file attached to a leg, carried on the board without its bytes.
export type FlightDocument = typeof FlightDocument.Type
export const FlightDocument = Schema.Struct({
	addedAt: DateTimeUtcFromFiniteMillis,
	flightId: FlightId,
	id: DocumentId,
	mime: DocumentMime
})

export type BookingDocument = typeof BookingDocument.Type
export const BookingDocument = Schema.Struct({data: Schema.Uint8Array, id: DocumentId, mime: DocumentMime})

// Coordinates only come from the airport directory. A printed bay belongs to this booking, never a live report.
export type Place = typeof Place.Type
export const Place = Schema.Struct({
	bay: Schema.OptionFromOptionalKey(Schema.String),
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

// One person on a flight, train or bus under their own reservation, a train's coach apart from its seat, either printed alone; a train saved before coaches were kept holds both in its seat, as "7 9A"; with its code, whether it stands and whether a boarding pass for them was read; a ticket that names nobody, or a flight saved before Trips read names, holds its reservation under no name. The e-ticket number, when a ticket prints it, tells two people of one name apart.
export type Traveller = typeof Traveller.Type
export const Traveller = Schema.Struct({
	boardingGroup: Schema.OptionFromOptionalKey(Schema.String),
	boardingPass: Schema.Boolean,
	coach: Schema.OptionFromOptionalKey(Schema.String),
	confirmation: Schema.OptionFromOptionalKey(Schema.String),
	name: Schema.OptionFromOptionalKey(Schema.String),
	seat: Schema.OptionFromOptionalKey(Schema.String),
	status: ReservationStatus,
	ticket: Schema.OptionFromOptionalKey(Schema.String)
})

// The operator and stations occupy the same fields as an airline and airports.
export type Mode = typeof Mode.Type
export const Mode = Schema.Literals(['flight', 'train', 'bus'])

// One row of `flights`: one service, a flight, train or bus ride, with everyone on it; places, travellers and the provider's latest report are values of the flight, kept as JSON. Absent is `Option.none()` in code, NULL in the row and a missing key on the wire.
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

export class StoredDocument extends Model.Class<StoredDocument>('StoredDocument')({
	addedAt: Schema.DateTimeUtcFromMillis,
	data: Schema.Uint8Array,
	id: DocumentId,
	mime: DocumentMime
}) {
	static readonly table = 'documents'
}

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

export type Segment = typeof Segment.Type
export const Segment = Schema.Literals([0, 1, 2, 3])

export type FlightList = readonly Flight[]

export type Board = typeof Board.Type
export const Board = Schema.Struct({documents: Schema.Array(FlightDocument), flights: Schema.Array(Flight.json)})

export type BoardCut = typeof BoardCut.Type
export const BoardCut = Schema.Struct({epoch: Schema.String, revision: Schema.Int})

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
export const ImportChannel = Schema.Literals(['foreground', 'share', 'mcp'])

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
	replayed: Schema.Boolean,
	upserted: Schema.Array(Flight.json)
})

// Times as the ticket prints them: local "2026-10-28T16:40", or with an offset when the source gives one.
export type LocalTime = typeof LocalTime.Type
export const LocalTime = pipe(
	Schema.String,
	Schema.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/u)),
	Schema.annotate({description: 'ISO date and time, local to the place unless the source gives an offset'})
)

// A service's digits without the leading zeros one document prints and another drops, so BA 0553 and BA 553 are one flight.
export const tripNumberOf = String.replace(/^0+(?=\d)/u, '')

// The model reads the printed side, so its description goes there.
function tripNumber(description: string) {
	return pipe(
		Schema.String.check(Schema.isPattern(/^\d+$/u)).annotate({description}),
		Schema.decodeTo(Schema.String, {decode: SchemaGetter.transform(tripNumberOf), encode: SchemaGetter.passthrough()})
	)
}

export type TripNumber = typeof TripNumber.Type
export const TripNumber = tripNumber('Digits only')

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
	flightNumber: tripNumber('Digits only, such as 553'),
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
	category: Schema.Literals(['FR', 'FA', 'FB', 'IC', 'ICN', 'RV', 'R', 'Italo']),
	confirmation: Schema.OptionFromOptionalKey(Short),
	departure: LocalTime,
	from: Station,
	operator: Schema.Literals(['Trenitalia', 'Italo']),
	status: ReservationStatus,
	to: Station,
	trainNumber: tripNumber('Digits only, such as 9611'),
	travellers: Schema.Array(
		Schema.Struct({
			coach: Schema.OptionFromOptionalKey(Short),
			name: Name.annotate({description: 'Given names then family name, without titles'}),
			seat: Schema.OptionFromOptionalKey(Short)
		})
	)
})

type BusStation = typeof BusStation.Type
const BusStation = Schema.Struct({
	bay: Schema.OptionFromOptionalKey(Short),
	city: Name.check(Schema.isMinLength(1)),
	name: Name.check(Schema.isMinLength(1)),
	timeZone: Short.annotate({description: 'IANA time zone for this city, e.g. Europe/Rome'})
})

export type ExtractedBus = typeof ExtractedBus.Type
export const ExtractedBus = Schema.Struct({
	arrival: LocalTime,
	confirmation: Schema.OptionFromOptionalKey(Short),
	departure: LocalTime,
	from: BusStation,
	line: Schema.OptionFromOptionalKey(Short),
	status: ReservationStatus,
	to: BusStation,
	travellers: Schema.Array(
		Schema.Struct({name: Schema.OptionFromOptionalKey(Name), seat: Schema.OptionFromOptionalKey(Short)})
	)
})

export type FlightExtraction = typeof FlightExtraction.Type
export const FlightExtraction = Schema.Struct({
	buses: Schema.Array(ExtractedBus),
	codeOnly: Schema.Boolean,
	flights: ExtractedFlights,
	trains: Schema.Array(ExtractedTrain)
})

export type ImportId = typeof ImportId.Type
export const ImportId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('ImportId'))

export class StoredImport extends Model.Class<StoredImport>('StoredImport')({
	fingerprint: Schema.String,
	id: ImportId,
	owner: UserId,
	result: Schema.fromJsonString(Schema.Struct({cut: BoardCut, receipt: ImportReceipt}))
}) {
	static readonly table = 'import_receipts'
}

export const FlightsRpcs = RpcGroup.make(
	Rpc.make('flights.document', {
		error: FlightsError,
		payload: Schema.Struct({id: DocumentId}),
		success: BookingDocument
	}),
	Rpc.make('flights.events', {error: FlightsError, stream: true, success: BoardEvent}),
	Rpc.make('flights.save', {
		error: Schema.Union([FlightsError, ImportError]),
		payload: Schema.Struct({id: ImportId, source: BookingUpload}),
		success: BookingImport
	}),
	Rpc.make('flights.remove', {error: FlightsError, payload: Schema.Struct({id: FlightId}), success: Schema.Boolean})
).middleware(RpcMember)
