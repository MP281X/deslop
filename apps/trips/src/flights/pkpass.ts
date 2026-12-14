import {
	Array,
	DateTime,
	Duration,
	Effect,
	Function,
	Match,
	Option,
	Record,
	Schema,
	Stream,
	String,
	Struct,
	pipe
} from 'effect'

import {Zip} from 'effect/encoding'

import {
	ExtractedFlight,
	FlightExtraction,
	FlightsError,
	LocalTime,
	Name,
	Short,
	TicketSource,
	TripNumber
} from './contract.ts'
import {BookingSource} from './import.ts'

const MAX_PASS_BYTES = 240_000

export type Scalar = typeof Scalar.Type
export const Scalar = Schema.Union([Schema.String, Schema.Finite])

class PassField extends Schema.Class<PassField, {readonly brand: unique symbol}>('trips/PassField')({
	label: Schema.OptionFromOptionalKey(Schema.String),
	semantics: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.Json)),
	value: Scalar
}) {}

class PassStyle extends Schema.Class<PassStyle, {readonly brand: unique symbol}>('trips/PassStyle')({
	auxiliaryFields: Schema.OptionFromOptionalKey(Schema.Array(PassField)),
	backFields: Schema.OptionFromOptionalKey(Schema.Array(PassField)),
	headerFields: Schema.OptionFromOptionalKey(Schema.Array(PassField)),
	primaryFields: Schema.OptionFromOptionalKey(Schema.Array(PassField)),
	secondaryFields: Schema.OptionFromOptionalKey(Schema.Array(PassField)),
	transitType: Schema.OptionFromOptionalKey(Schema.String)
}) {}

// The keys of Apple's pass.json a booking is read from; the archive's other keys never leave this file.
class Pass extends Schema.Class<Pass, {readonly brand: unique symbol}>('trips/Pass')({
	boardingPass: Schema.OptionFromOptionalKey(PassStyle),
	coupon: Schema.OptionFromOptionalKey(PassStyle),
	description: Schema.OptionFromOptionalKey(Schema.String),
	eventTicket: Schema.OptionFromOptionalKey(PassStyle),
	generic: Schema.OptionFromOptionalKey(PassStyle),
	organizationName: Schema.OptionFromOptionalKey(Schema.String),
	semantics: Schema.OptionFromOptionalKey(Schema.Record(Schema.String, Schema.Json)),
	storeCard: Schema.OptionFromOptionalKey(PassStyle)
}) {}

// Apple's semantic tags for an airline boarding pass, typed by the issuer, on the pass or on its fields.
class FlightSemantics extends Schema.Class<FlightSemantics, {readonly brand: unique symbol}>('trips/FlightSemantics')({
	airlineCode: Short,
	boardingGroup: Schema.OptionFromOptionalKey(Short),
	confirmationNumber: Schema.OptionFromOptionalKey(Short),
	currentArrivalDate: Schema.OptionFromOptionalKey(LocalTime),
	currentBoardingDate: Schema.OptionFromOptionalKey(LocalTime),
	currentDepartureDate: Schema.OptionFromOptionalKey(LocalTime),
	departureAirportCode: Short,
	destinationAirportCode: Short,
	duration: Schema.OptionFromOptionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
	flightNumber: Schema.Natural,
	originalArrivalDate: Schema.OptionFromOptionalKey(LocalTime),
	originalBoardingDate: Schema.OptionFromOptionalKey(LocalTime),
	originalDepartureDate: Schema.OptionFromOptionalKey(LocalTime),
	passengerName: Schema.OptionFromOptionalKey(
		Schema.Struct({
			familyName: Schema.OptionFromOptionalKey(Schema.String),
			givenName: Schema.OptionFromOptionalKey(Schema.String)
		})
	),
	seats: Schema.OptionFromOptionalKey(
		Schema.Array(
			Schema.Struct({
				seatIdentifier: Schema.OptionFromOptionalKey(Short),
				seatNumber: Schema.OptionFromOptionalKey(Short),
				seatRow: Schema.OptionFromOptionalKey(Short)
			})
		)
	),
	transitProvider: Schema.OptionFromOptionalKey(Name)
}) {}

const readPass = Effect.fnUntraced(function* (bytes: Uint8Array) {
	const read = yield* Stream.make(bytes).pipe(
		Stream.pipeThroughChannel(Zip.decode()),
		Stream.filter(entry => entry.header.path === 'pass.json'),
		// A body is read before the next entry is pulled, and counted, since a deflated entry may carry no size.
		Stream.mapEffect(entry =>
			entry.body.pipe(
				Stream.mapAccumEffect(Function.constant(0), (total, chunk) =>
					(entry.header.size ?? 0) > MAX_PASS_BYTES || total + chunk.length > MAX_PASS_BYTES
						? Effect.fail(FlightsError.make({message: 'The Wallet pass is too large.'}))
						: Effect.succeed([total + chunk.length, [chunk]] as const)
				),
				Stream.decodeText,
				Stream.mkString
			)
		),
		Stream.runHead,
		Effect.catchTag('ZipError', cause =>
			FlightsError.make({
				cause: Option.some(cause),
				message: pipe(
					Match.value(cause.kind),
					Match.when(
						'Unsupported',
						Function.constant('The Wallet pass is encrypted or uses an unsupported compression.')
					),
					Match.orElse(Function.constant('The Wallet pass is not a valid ZIP archive.'))
				)
			})
		)
	)
	if (Option.isNone(read)) {
		return yield* FlightsError.make({message: 'The Wallet pass has no pass.json.'})
	}
	return yield* pipe(
		read.value,
		Schema.decodeEffect(Schema.fromJsonString(Pass)),
		Effect.mapError(cause =>
			FlightsError.make({cause: Option.some(cause), message: 'The Wallet pass JSON could not be read.'})
		)
	)
})

// An airline boarding pass whose semantic tags give its flight is saved from them; any other pass sends the AI only its printed fields. Either way the pass itself is kept as the ticket.
export const passBooking = Effect.fn('Flights.passBooking')(function* (bytes: Uint8Array) {
	const pass = yield* readPass(bytes)
	const fields = pipe(
		Option.firstSomeOf([pass.boardingPass, pass.eventTicket, pass.generic, pass.coupon, pass.storeCard]),
		Option.map(style =>
			Array.flatten(
				Array.getSomes([
					style.headerFields,
					style.primaryFields,
					style.secondaryFields,
					style.auxiliaryFields,
					style.backFields
				])
			)
		),
		Option.getOrElse(Array.empty)
	)
	const semantics: Record.ReadonlyRecord<string, Schema.Json> = {
		...Record.fromEntries(
			Array.flatMap(fields, field => Record.toEntries(Option.getOrElse(field.semantics, Record.empty)))
		),
		...Option.getOrElse(pass.semantics, Record.empty)
	}
	// The flight an airline pass types in full, or nothing, for the AI to read from its printed fields.
	const typed = Option.gen(function* () {
		yield* pipe(
			pass.boardingPass,
			Option.flatMap(Struct.get('transitType')),
			Option.filter(type => type === 'PKTransitTypeAir')
		)
		const tags = yield* Schema.decodeUnknownOption(FlightSemantics)(semantics)
		const departure = yield* Option.firstSomeOf([tags.originalDepartureDate, tags.currentDepartureDate])
		// A pass that gives only the flight's length arrives that long after departure, in the departure's offset.
		const lasted = pipe(
			Option.all([DateTime.makeZonedFromString(String.replace(departure, /Z$/u, '+00:00')), tags.duration]),
			Option.map(both => DateTime.formatIsoOffset(DateTime.addDuration(both[0], Duration.seconds(both[1])))),
			Option.flatMap(Schema.decodeOption(LocalTime))
		)
		const arrival = yield* Option.firstSomeOf([tags.originalArrivalDate, tags.currentArrivalDate, lasted])
		const name = pipe(
			tags.passengerName,
			Option.map(parts => pipe(Array.getSomes([parts.givenName, parts.familyName]), Array.join(' '), String.trim)),
			Option.filter(String.isNonEmpty),
			// Airlines often keep the name in capitals.
			Option.map(full =>
				full === String.toUpperCase(full)
					? pipe(String.toLowerCase(full), String.split(' '), Array.map(String.capitalize), Array.join(' '))
					: full
			),
			Option.flatMap(Schema.decodeOption(Name))
		)
		const place = Option.flatMap(tags.seats, Array.head)
		const seat = Option.firstSomeOf([
			Option.flatMap(place, Struct.get('seatIdentifier')),
			pipe(
				place,
				Option.flatMap(found => Option.all([found.seatRow, found.seatNumber])),
				Option.map(parts => (String.startsWith(parts[1], parts[0]) ? parts[1] : `${parts[0]}${parts[1]}`))
			),
			Option.flatMap(place, Struct.get('seatNumber'))
		])
		const airlineName = yield* Option.orElse(tags.transitProvider, () =>
			Option.flatMap(pass.organizationName, Schema.decodeOption(Name))
		)
		const flightNumber = yield* Schema.decodeOption(TripNumber)(`${tags.flightNumber}`)
		return ExtractedFlight.make({
			airlineCode: tags.airlineCode,
			airlineName,
			arrival,
			boarding: Option.firstSomeOf([tags.originalBoardingDate, tags.currentBoardingDate]),
			confirmation: tags.confirmationNumber,
			departure,
			document: 'boarding-pass',
			flightNumber,
			from: tags.departureAirportCode,
			status: 'confirmed',
			to: tags.destinationAirportCode,
			travellers: Option.match(name, {
				onNone: Array.empty,
				onSome: traveller => [
					{boardingGroup: tags.boardingGroup, boardingPass: true, name: traveller, seat, ticket: Option.none()}
				]
			})
		})
	})
	if (Option.isSome(typed)) {
		return BookingSource.cases.typed.make({
			extraction: FlightExtraction.make({buses: [], codeOnly: false, flights: [typed.value], trains: []}),
			pass: Option.some(bytes)
		})
	}
	const source = yield* Effect.mapError(
		TicketSource.cases.text.makeEffect({
			text: Array.join(
				[
					...Array.getSomes([pass.organizationName, pass.description]),
					...Array.flatMap(Record.toEntries(semantics), entry =>
						Schema.is(Scalar)(entry[1]) ? [`${entry[0]}: ${entry[1]}`] : []
					),
					...Array.map(fields, field =>
						Option.match(field.label, {onNone: () => `${field.value}`, onSome: label => `${label}: ${field.value}`})
					)
				],
				'\n'
			)
		}),
		cause => FlightsError.make({cause: Option.some(cause), message: 'The Wallet pass prints no booking.'})
	)
	return BookingSource.cases.read.make({pass: Option.some(bytes), source, walletPass: Option.isSome(pass.boardingPass)})
})
