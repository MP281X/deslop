import {Duration, Effect, Schema, SchemaGetter, Option, String, Tuple, pipe} from 'effect'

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

export class RidesError extends Schema.TaggedError<RidesError, {readonly brand: unique symbol}>()('RidesError', {
	cause: LocalCause,
	message: Schema.String
}) {}

export class ImportError extends Schema.TaggedError<ImportError, {readonly brand: unique symbol}>()('ImportError', {
	cause: LocalCause,
	message: Schema.String,
	reason: Schema.Literals(['bare-url', 'no-ride', 'code-only', 'invalid-segments', 'preparation-timeout', 'outage'])
}) {}

export const bareUrlMessage = 'Use booking text, an image or a PDF instead.'

export const rejectBookingLink = Effect.fn('Rides.rejectBookingLink')(function* (text: string) {
	// A link alone is not a ticket. Keep the text of a confirmation that includes one.
	if (Option.isSome(String.match(String.trim(text), /^https?:\/\/[^\s]+$/iu))) {
		return yield* ImportError.make({message: bareUrlMessage, reason: 'bare-url'})
	}
})

export const IMAGE_BYTES = 4_000_000

export type TicketSource = typeof TicketSource.Type
export const TicketSource = Schema.TaggedUnion({
	image: {image: Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES))},
	pdf: {pdf: Schema.Uint8Array.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES))},
	text: {text: Schema.NonEmptyString.check(Schema.isMaxLength(60_000))}
})

export type RideId = typeof RideId.Type
export const RideId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('RideId'))

export type DocumentId = typeof DocumentId.Type
export const DocumentId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('DocumentId'))

export type DocumentMime = typeof DocumentMime.Type
export const DocumentMime = Schema.Literals(['application/pdf', 'application/vnd.apple.pkpass', 'image/jpeg'])

// One saved ticket file attached to a leg, carried on the board without its bytes.
export class RideDocument extends Schema.Class<RideDocument, {readonly brand: unique symbol}>('trips/RideDocument')({
	addedAt: DateTimeUtcFromFiniteMillis,
	id: DocumentId,
	mime: DocumentMime,
	rideId: RideId
}) {
	static key(this: void, row: RideDocument) {
		return Tuple.make(row.rideId, row.id)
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

// What the ride's provider reports; every field is absent until the provider knows it, and each check replaces the whole record.
export class RideTracking extends Schema.Class<RideTracking, {readonly brand: unique symbol}>('trips/RideTracking')({
	arrivalActual: absent(DateTimeUtcFromFiniteMillis),
	arrivalEstimated: absent(DateTimeUtcFromFiniteMillis),
	checkedAt: DateTimeUtcFromFiniteMillis,
	departureActual: absent(DateTimeUtcFromFiniteMillis),
	departureEstimated: absent(DateTimeUtcFromFiniteMillis),
	departureGate: absent(Schema.String),
	departureTerminal: absent(Schema.String),
	previousGate: absent(Schema.String),
	providerId: absent(ProviderFlightId),
	state: TrackingState
}) {}

// The traveller's place on a flight, train or bus, a train's coach apart from its seat, either printed alone; with its code, whether it stands and whether a boarding pass was read.
export class Reservation extends Schema.Class<Reservation, {readonly brand: unique symbol}>('trips/Reservation')({
	boardingGroup: absent(Schema.String),
	boardingPass: Schema.Boolean,
	coach: absent(Schema.String),
	confirmation: absent(Schema.String),
	seat: absent(Schema.String),
	// The seat came from a boarding pass, so a later booking that prints another never replaces it.
	seatOnPass: absent(Schema.Literal(true)),
	status: ReservationStatus,
	ticket: absent(Schema.String)
}) {}

// The operator and stations occupy the same fields as an airline and airports.
export type Mode = typeof Mode.Type
export const Mode = Schema.Literals(['flight', 'train', 'bus'])

// One service, a flight, train or bus ride; places, the reservation and the provider's latest report are values of the ride, kept as JSON. Absent is `Option.none()` in code, NULL in the row and a missing key on the wire.
export class Ride extends Model.Class<Ride>('Ride')({
	airline: Schema.String,
	airlineCode: Schema.String,
	arrives: Schema.DateTimeUtcFromMillis,
	boardingAt: Model.FieldOption(Schema.DateTimeUtcFromMillis),
	departs: Schema.DateTimeUtcFromMillis,
	from: Model.JsonFromString(Place),
	id: RideId,
	live: Model.FieldOption(Model.JsonFromString(RideTracking)),
	mode: Mode,
	number: Schema.String,
	reservation: Model.JsonFromString(Reservation),
	to: Model.JsonFromString(Place)
}) {
	static readonly table = 'rides'
}

export class StoredDocument extends Model.Class<StoredDocument>('StoredDocument')({
	addedAt: Schema.DateTimeUtcFromMillis,
	data: Schema.Uint8Array,
	id: DocumentId,
	mime: DocumentMime
}) {
	static readonly table = 'documents'
}

export class RideDocumentLink extends Model.Class<RideDocumentLink>('RideDocumentLink')({
	documentId: DocumentId,
	rideId: RideId
}) {
	static readonly table = 'ride_documents'
}

// Where the day stands: at the gate, boarding, away from the gate before takeoff, in the air, and landed at its end.
export type RidePhase = typeof RidePhase.Type
export const RidePhase = Schema.Literals(['gate', 'boarding', 'taxiing', 'airborne', 'landed', 'cancelled', 'diverted'])

export type RideList = readonly Ride[]

export class Board extends Schema.Class<Board, {readonly brand: unique symbol}>('trips/Board')({
	documents: Schema.Array(RideDocument),
	rides: Schema.Array(Ride.json)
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
	boardingGroup: nonBlank(Schema.OptionFromOptionalKey(Short)),
	confirmation: nonBlank(Schema.OptionFromOptionalKey(Short)),
	departure: LocalTime,
	document: Schema.Literals(['reservation', 'boarding-pass', 'cancellation']),
	flightNumber: tripNumber('Digits only, such as 553'),
	from: Short.annotate({description: 'IATA airport code'}),
	seat: nonBlank(Schema.OptionFromOptionalKey(Short)),
	status: ReservationStatus,
	ticket: nonBlank(
		Schema.OptionFromOptionalKey(Short.annotate({description: 'The e-ticket number, such as 125 2345678901'}))
	),
	to: Short.annotate({description: 'IATA airport code'})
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
	coach: nonBlank(Schema.OptionFromOptionalKey(Short)),
	confirmation: nonBlank(Schema.OptionFromOptionalKey(Short)),
	departure: LocalTime,
	from: Station,
	operator: Schema.Literals(['Trenitalia', 'Italo']),
	seat: nonBlank(Schema.OptionFromOptionalKey(Short)),
	status: ReservationStatus,
	to: Station,
	trainNumber: tripNumber('Digits only, such as 9611')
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
	seat: nonBlank(Schema.OptionFromOptionalKey(Short)),
	status: ReservationStatus,
	to: BusStation
}) {}

export class RideExtraction extends Schema.Class<RideExtraction, {readonly brand: unique symbol}>(
	'trips/RideExtraction'
)({
	buses: Schema.Array(ExtractedBus),
	codeOnly: Schema.Boolean,
	flights: ExtractedFlights,
	trains: Schema.Array(ExtractedTrain)
}) {}

export type ImportId = typeof ImportId.Type
export const ImportId = pipe(Schema.String, Schema.check(Schema.isUUID()), Schema.brand('ImportId'))

// A share already saved and its answer, the cancellations that matched no booking, so one that iOS sends again is neither read nor saved twice.
export class SavedImport extends Model.Class<SavedImport>('SavedImport')({
	id: ImportId,
	unmatchedCancellations: Schema.Int
}) {
	static readonly table = 'import_receipts'
}

// One page of a ticket drawn for a browser, and the text it prints.
export class TicketPage extends Schema.Class<TicketPage, {readonly brand: unique symbol}>('trips/TicketPage')({
	image: Schema.Uint8ArrayFromBase64,
	text: Schema.String
}) {}

export const RidesRpcs = RpcGroup.make(
	Rpc.make('rides.pages', {error: RidesError, payload: {id: DocumentId}, success: Schema.Array(TicketPage)}),
	Rpc.make('rides.document', {error: RidesError, payload: {id: DocumentId}, success: BookingDocument}),
	Rpc.make('rides.remove', {error: RidesError, payload: {id: RideId}}),
	Rpc.make('rides.watch', {error: RidesError, stream: true, success: Board})
).middleware(RpcMember)
