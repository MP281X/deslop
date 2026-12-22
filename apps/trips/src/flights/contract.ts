import {Duration, Effect, Schema, SchemaGetter, Option, String, Tuple, pipe} from 'effect'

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

// Printed text, trimmed, blank as absent.
export function nonBlank<S extends Schema.Codec<Option.Option<string>, unknown>>(schema: S) {
	return schema.pipe(
		Schema.decodeTo(Schema.Option(Schema.String), {
			decode: SchemaGetter.transform((printed: Option.Option<string>) =>
				Option.flatMap(printed, value => Option.liftPredicate(String.trim(value), String.isNonEmpty))
			),
			encode: SchemaGetter.passthrough()
		})
	)
}

// An optional field that a constructor leaves absent unless given.
export function absent<S extends Schema.Top>(schema: S) {
	return Schema.OptionFromOptionalKey(schema).pipe(Schema.withConstructorDefault(Effect.succeedNone))
}

export type PlaceCode = typeof PlaceCode.Type
export const PlaceCode = pipe(Schema.String, Schema.brand('PlaceCode'))
export type ProviderFlightId = typeof ProviderFlightId.Type
export const ProviderFlightId = pipe(Schema.String, Schema.brand('ProviderFlightId'))

export class FlightsError extends Schema.TaggedError<FlightsError, {readonly brand: unique symbol}>()('FlightsError', {
	cause: LocalCause,
	message: Schema.String
}) {}

export class SegmentIssue extends Schema.Class<SegmentIssue, {readonly brand: unique symbol}>('trips/SegmentIssue')({
	detail: Schema.String,
	field: Schema.Literals(['from', 'to', 'boarding', 'departure', 'arrival']),
	segment: Schema.Int
}) {}

export class ImportError extends Schema.TaggedError<ImportError, {readonly brand: unique symbol}>()('ImportError', {
	cause: LocalCause,
	issues: Schema.OptionFromOptionalKey(Schema.Array(SegmentIssue)),
	message: Schema.String,
	reason: Schema.Literals(['bare-url', 'no-flight', 'code-only', 'invalid-segments', 'preparation-timeout', 'outage'])
}) {}

export const bareUrlMessage = 'Use booking text, an image or a PDF instead.'

export const rejectBookingLink = Effect.fn('Flights.rejectBookingLink')(function* (text: string) {
	// A link alone is not a ticket. Keep the text of a confirmation that includes one.
	if (Option.isSome(String.match(String.trim(text), /^https?:\/\/[^\s]+$/iu))) {
		return yield* ImportError.make({issues: Option.none(), message: bareUrlMessage, reason: 'bare-url'})
	}
})

export const IMAGE_BYTES = 4_000_000

export type TicketSource = typeof TicketSource.Type
export const TicketSource = Schema.TaggedUnion({
	image: {image: Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES))},
	pdf: {pdf: Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES))},
	text: {text: Schema.NonEmptyString.check(Schema.isMaxLength(60_000))}
})

export type FlightId = typeof FlightId.Type
export const FlightId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('FlightId'))

export type DocumentId = typeof DocumentId.Type
export const DocumentId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('DocumentId'))

export type DocumentMime = typeof DocumentMime.Type
export const DocumentMime = Schema.Literals(['application/pdf', 'application/vnd.apple.pkpass', 'image/jpeg'])

// One saved ticket file attached to a leg, carried on the board without its bytes.
export class FlightDocument extends Schema.Class<FlightDocument, {readonly brand: unique symbol}>(
	'trips/FlightDocument'
)({addedAt: DateTimeUtcFromFiniteMillis, flightId: FlightId, id: DocumentId, mime: DocumentMime}) {
	static key(this: void, row: FlightDocument) {
		return Tuple.make(row.flightId, row.id)
	}
}

export class BookingDocument extends Schema.Class<BookingDocument, {readonly brand: unique symbol}>(
	'trips/BookingDocument'
)({data: Schema.Uint8Array, id: DocumentId, mime: DocumentMime}) {}

// Coordinates only come from the airport directory. A printed bay belongs to this booking, never a live report.
export class Place extends Schema.Class<Place, {readonly brand: unique symbol}>('trips/Place')({
	bay: absent(Schema.String),
	city: absent(Schema.String),
	code: absent(PlaceCode),
	latitude: absent(Schema.Finite),
	longitude: absent(Schema.Finite),
	name: Schema.String,
	timeZone: Schema.String
}) {}

export type ReservationStatus = typeof ReservationStatus.Type
// Whether the reservation stands; a cancelled one stays listed so the change is visible.
export const ReservationStatus = Schema.Literals(['confirmed', 'cancelled'])

export type TrackingState = typeof TrackingState.Type
export const TrackingState = Schema.Literals([
	'scheduled',
	'departed',
	'airborne',
	'landed',
	'arrived',
	'cancelled',
	'diverted'
])

// What the flight provider reports; every field is absent until the provider knows it, and each check replaces the whole record.
export class FlightTracking extends Schema.Class<FlightTracking, {readonly brand: unique symbol}>(
	'trips/FlightTracking'
)({
	aircraft: absent(Schema.String),
	arrivalActual: absent(DateTimeUtcFromFiniteMillis),
	arrivalEstimated: absent(DateTimeUtcFromFiniteMillis),
	// The platform a train reaches, so the change to the next one names both.
	arrivalPlatform: absent(Schema.String),
	checkedAt: DateTimeUtcFromFiniteMillis,
	departureActual: absent(DateTimeUtcFromFiniteMillis),
	departureEstimated: absent(DateTimeUtcFromFiniteMillis),
	departureGate: absent(Schema.String),
	departureTerminal: absent(Schema.String),
	previousGate: absent(Schema.String),
	providerId: absent(ProviderFlightId),
	state: TrackingState,
	takeoffActual: absent(DateTimeUtcFromFiniteMillis)
}) {}

// One person on a flight, train or bus under their own reservation, a train's coach apart from its seat, either printed alone; a train saved before coaches were kept holds both in its seat, as "7 9A"; with its code, whether it stands and whether a boarding pass for them was read; a ticket that names nobody, or a flight saved before Trips read names, holds its reservation under no name. The e-ticket number, when a ticket prints it, tells two people of one name apart.
export class Traveller extends Schema.Class<Traveller, {readonly brand: unique symbol}>('trips/Traveller')({
	boardingGroup: absent(Schema.String),
	boardingPass: Schema.Boolean,
	coach: absent(Schema.String),
	confirmation: absent(Schema.String),
	name: absent(Schema.String),
	seat: absent(Schema.String),
	status: ReservationStatus,
	ticket: absent(Schema.String)
}) {}

// The operator and stations occupy the same fields as an airline and airports.
export type Mode = typeof Mode.Type
export const Mode = Schema.Literals(['flight', 'train', 'bus'])

// One service, a flight, train or bus ride, with everyone on it, as `SavedFlight` keeps it; places, travellers and the provider's latest report are values of the flight, kept as JSON. Absent is `Option.none()` in code, NULL in the row and a missing key on the wire.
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
}) {}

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

export class Board extends Schema.Class<Board, {readonly brand: unique symbol}>('trips/Board')({
	documents: Schema.Array(FlightDocument),
	flights: Schema.Array(Flight.json)
}) {}

export class BoardCut extends Schema.Class<BoardCut, {readonly brand: unique symbol}>('trips/BoardCut')({
	epoch: Schema.String,
	revision: Schema.Int
}) {}

export class ReadBoard extends Board.extend<ReadBoard>('trips/ReadBoard')({
	cut: Schema.OptionFromOptionalKey(BoardCut)
}) {}

export class BoardEvent extends Schema.Class<BoardEvent, {readonly brand: unique symbol}>('trips/BoardEvent')({
	cut: BoardCut,
	documents: Schema.Struct({removed: Schema.Array(FlightDocument), upserted: Schema.Array(FlightDocument)}),
	flights: Schema.Struct({removed: Schema.Array(FlightId), upserted: Schema.Array(Flight.json)}),
	reset: Schema.Boolean
}) {}

export class FlightChanges extends Schema.Class<FlightChanges, {readonly brand: unique symbol}>('trips/FlightChanges')({
	count: Schema.Int,
	ids: Schema.Array(FlightId)
}) {
	static of(ids: readonly FlightId[]) {
		return FlightChanges.make({count: ids.length, ids})
	}
}

export class ImportReceipt extends Schema.Class<ImportReceipt, {readonly brand: unique symbol}>('trips/ImportReceipt')({
	cancelled: Schema.Array(FlightId),
	inserted: FlightChanges,
	removed: FlightChanges,
	unchanged: FlightChanges,
	unmatchedCancellations: Schema.Int,
	updated: FlightChanges
}) {}

export class BookingImport extends Schema.Class<BookingImport, {readonly brand: unique symbol}>('trips/BookingImport')({
	attached: Schema.Array(FlightDocumentLink),
	cut: BoardCut,
	documents: Schema.Array(FlightDocument),
	linked: Schema.Array(FlightDocumentLink),
	receipt: ImportReceipt,
	replayed: Schema.Boolean,
	served: Schema.Array(FlightId),
	upserted: Schema.Array(Flight.json)
}) {}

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

export class ExtractedFlight extends Schema.Class<ExtractedFlight, {readonly brand: unique symbol}>(
	'trips/ExtractedFlight'
)({
	airlineCode: Short.annotate({description: 'IATA airline designator, such as BA or FR'}),
	airlineName: Name,
	arrival: LocalTime,
	boarding: Schema.OptionFromOptionalKey(LocalTime),
	confirmation: nonBlank(Schema.OptionFromOptionalKey(Short)),
	departure: LocalTime,
	document: Schema.Literals(['reservation', 'boarding-pass', 'cancellation']),
	flightNumber: tripNumber('Digits only, such as 553'),
	from: Short.annotate({description: 'IATA airport code'}),
	status: ReservationStatus,
	to: Short.annotate({description: 'IATA airport code'}),
	travellers: Schema.Array(
		Schema.Struct({
			boardingGroup: nonBlank(Schema.OptionFromOptionalKey(Short)),
			boardingPass: Schema.Boolean.annotate({
				description: 'Positive boarding-pass evidence specifically for this passenger and segment'
			}),
			name: Name.annotate({description: 'Given names then family name, without titles, such as Matteo Rossi'}),
			seat: nonBlank(Schema.OptionFromOptionalKey(Short)),
			ticket: nonBlank(
				Schema.OptionFromOptionalKey(
					Short.annotate({description: "The passenger's e-ticket number, such as 125 2345678901"})
				)
			)
		})
	).annotate({description: 'Every passenger the text names for this flight'})
}) {}

export type ExtractedFlights = typeof ExtractedFlights.Type
export const ExtractedFlights = Schema.Array(ExtractedFlight)

class Station extends Schema.Class<Station, {readonly brand: unique symbol}>('trips/Station')({
	city: Name,
	code: Short.annotate({description: "The station's Italian province code, such as MI, BO, RM, FI or NA"}),
	name: Name.annotate({description: 'The station as printed, such as Milano Centrale or Roma Termini'})
}) {}

export class ExtractedTrain extends Schema.Class<ExtractedTrain, {readonly brand: unique symbol}>(
	'trips/ExtractedTrain'
)({
	arrival: LocalTime,
	category: Schema.Literals(['FR', 'FA', 'FB', 'IC', 'ICN', 'RV', 'R', 'Italo']),
	confirmation: nonBlank(Schema.OptionFromOptionalKey(Short)),
	departure: LocalTime,
	from: Station,
	operator: Schema.Literals(['Trenitalia', 'Italo']),
	status: ReservationStatus,
	to: Station,
	trainNumber: tripNumber('Digits only, such as 9611'),
	travellers: Schema.Array(
		Schema.Struct({
			coach: nonBlank(Schema.OptionFromOptionalKey(Short)),
			name: Name.annotate({description: 'Given names then family name, without titles'}),
			seat: nonBlank(Schema.OptionFromOptionalKey(Short))
		})
	)
}) {}

class BusStation extends Schema.Class<BusStation, {readonly brand: unique symbol}>('trips/BusStation')({
	bay: nonBlank(Schema.OptionFromOptionalKey(Short)),
	city: Name.check(Schema.isMinLength(1)),
	name: Name.check(Schema.isMinLength(1)),
	timeZone: Short.annotate({description: 'IANA time zone for this city, e.g. Europe/Rome'})
}) {}

export class ExtractedBus extends Schema.Class<ExtractedBus, {readonly brand: unique symbol}>('trips/ExtractedBus')({
	arrival: LocalTime,
	confirmation: nonBlank(Schema.OptionFromOptionalKey(Short)),
	departure: LocalTime,
	from: BusStation,
	line: nonBlank(Schema.OptionFromOptionalKey(Short)),
	status: ReservationStatus,
	to: BusStation,
	travellers: Schema.Array(
		Schema.Struct({
			name: nonBlank(Schema.OptionFromOptionalKey(Name)),
			seat: nonBlank(Schema.OptionFromOptionalKey(Short))
		})
	)
}) {}

export class FlightExtraction extends Schema.Class<FlightExtraction, {readonly brand: unique symbol}>(
	'trips/FlightExtraction'
)({
	buses: Schema.Array(ExtractedBus),
	codeOnly: Schema.Boolean,
	flights: ExtractedFlights,
	trains: Schema.Array(ExtractedTrain)
}) {}

// What undoing a share took back: the flights it added, gone; the flights it changed or that a later share landed on, which stay as they are.
export class UndoneShare extends Schema.Class<UndoneShare, {readonly brand: unique symbol}>('trips/UndoneShare')({
	kept: Schema.Int,
	removed: Schema.Int
}) {}

export type ImportId = typeof ImportId.Type
export const ImportId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('ImportId'))

export class StoredImport extends Model.Class<StoredImport>('StoredImport')({
	fingerprint: Schema.String,
	id: ImportId,
	owner: UserId,
	result: Schema.fromJsonString(
		Schema.Struct({
			// The files it only added to flights it left as they were, which Undo takes off again.
			attached: Schema.Array(FlightDocumentLink).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([]))),
			cut: BoardCut,
			// Every file it brought, new or already there, so undoing another share never takes one of these.
			linked: Schema.Array(FlightDocumentLink).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([]))),
			receipt: ImportReceipt,
			// The flights the ticket is for, without the ones its travellers left for them.
			served: Schema.Array(FlightId).pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed([]))),
			// Taken back by its owner: it protects nothing any more, and what it left for another share goes with that one.
			undone: Schema.Boolean.pipe(Schema.withDecodingDefaultTypeKey(Effect.succeed(false)))
		})
	)
}) {
	static readonly table = 'import_receipts'
}

// One page of a ticket drawn for a browser, and the text it prints.
export class TicketPage extends Schema.Class<TicketPage, {readonly brand: unique symbol}>('trips/TicketPage')({
	image: Schema.Uint8ArrayFromBase64,
	text: Schema.String
}) {}

export const FlightsRpcs = RpcGroup.make(
	Rpc.make('flights.pages', {error: FlightsError, payload: {id: DocumentId}, success: Schema.Array(TicketPage)}),
	Rpc.make('flights.document', {error: FlightsError, payload: {id: DocumentId}, success: BookingDocument}),
	Rpc.make('flights.events', {error: FlightsError, stream: true, success: BoardEvent}),
	Rpc.make('flights.remove', {error: FlightsError, payload: {id: FlightId}, success: Schema.Boolean}),
	// Brings a deleted train back, whole as it was; false once it is gone for good.
	Rpc.make('flights.restore', {error: FlightsError, payload: {id: FlightId}, success: Schema.Boolean})
).middleware(RpcMember)
