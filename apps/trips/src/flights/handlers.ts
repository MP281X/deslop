import {
	Array,
	ByteSize,
	DateTime,
	Effect,
	Match,
	Metric,
	Option,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'
import type {SchemaIssue} from 'effect'

import {HttpIncomingMessage, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CurrentUser} from '@deslop/runtime/shared/auth'
import {counted} from '@deslop/runtime/shared/metrics'

import {
	FlightsError,
	FlightsRpcs,
	IMAGE_BYTES,
	ImportId,
	ImportError,
	ImportReceipt,
	TicketSource,
	UndoneShare
} from './contract.ts'
import {BookingSource, retryable} from './import.ts'
import {passBooking} from './pkpass.ts'
import {Flights} from './server.ts'

import {SharedTickets, TripCard, sharedCard} from '#home/screen.ts'
import {boardingPages} from '#tickets/render.ts'

// Booking imports by channel and how they ended.
const imports = Metric.counter('trips.imports', {description: 'Booking imports by channel and outcome'})

export const flightsHandlers = FlightsRpcs.toLayer(
	Effect.map(Flights, flights => ({
		'flights.document': request => flights.document(request.id),
		'flights.events': () => flights.events,
		'flights.pages': request => Effect.flatMap(flights.document(request.id), boardingPages),
		'flights.remove': request => flights.remove(request.id),
		'flights.restore': request => flights.restore(request.id)
	}))
)

function ticket(made: Effect.Effect<TicketSource, SchemaIssue.Issue>) {
	return Effect.mapBoth(made, {
		onFailure: cause => FlightsError.make({cause: Option.some(cause), message: 'The ticket is empty or too large.'}),
		onSuccess: source => BookingSource.cases.read.make({source, walletPass: false})
	})
}

export type CaptionedImage = typeof CaptionedImage.Type
export const CaptionedImage = Schema.fromJsonString(
	Schema.Struct({
		image: Schema.Uint8ArrayFromBase64.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES)),
		text: TicketSource.cases.text.fields.text
	})
)

const shareSources: Record.ReadonlyRecord<string, (bytes: Uint8Array) => Effect.Effect<BookingSource, FlightsError>> = {
	'application/json': bytes =>
		Effect.mapBoth(Schema.decodeEffect(CaptionedImage)(new TextDecoder().decode(bytes)), {
			onFailure: cause =>
				FlightsError.make({cause: Option.some(cause), message: 'The shared image or text is invalid.'}),
			onSuccess: input =>
				BookingSource.cases.read.make({
					caption: Option.some(input.text),
					source: TicketSource.cases.image.make({image: input.image}),
					walletPass: false
				})
		}),
	'application/pdf': bytes => ticket(TicketSource.cases.pdf.makeEffect({pdf: bytes})),
	'application/vnd.apple.pkpass': passBooking,
	'image/jpeg': bytes => ticket(TicketSource.cases.image.makeEffect({image: bytes})),
	'text/plain': bytes => ticket(TicketSource.cases.text.makeEffect({text: new TextDecoder().decode(bytes)}))
}

export const flightsHttp = layerHttp(
	Effect.map(Flights, flights => [
		route.member(
			'POST',
			'/share',
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				// The type decides before the body is read, so an unsupported share is refused without buffering it.
				const type = String.trim(String.split(request.headers['content-type'] ?? '', ';')[0])
				const source = Option.getOrUndefined(Record.get(shareSources, type))
				if (Predicate.isUndefined(source)) {
					return HttpServerResponse.text('Share booking text, an image, a PDF or a Wallet pass.', {status: 415})
				}

				const id = Option.getOrUndefined(Schema.decodeUnknownOption(ImportId)(request.headers['idempotency-key']))
				if (Predicate.isUndefined(id)) return HttpServerResponse.text('A share ID is required.', {status: 400})
				const bytes = new Uint8Array(yield* request.arrayBuffer)
				const result = yield* counted(
					imports,
					outcome => ({channel: 'share', outcome}),
					flights.save((yield* CurrentUser).id, source(bytes), Option.some({bytes, id, type}))
				)
				return yield* HttpServerResponse.schemaJson(ImportReceipt)(result.receipt)
			}).pipe(
				Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(IMAGE_BYTES)),
				// A refusal is encoded from the failure through these fields, so Share gets its safe copy and never its cause.
				Effect.catchTags({
					FlightsError: error =>
						HttpServerResponse.schemaJson(Schema.Struct(Struct.pick(FlightsError.fields, ['message'])))(error, {
							status: 422
						}),
					HttpServerError: error =>
						Effect.succeed(
							pipe(
								Match.value(error.reason),
								Match.when({reason: 'BodyTooLarge'}, () =>
									HttpServerResponse.text('The ticket is too large.', {status: 413})
								),
								Match.orElse(() => HttpServerResponse.text('The transfer was interrupted.', {status: 503}))
							)
						),
					// Share retains an uncertain upload for the traveller to check before sending again.
					ImportError: error =>
						HttpServerResponse.schemaJson(
							Schema.Struct(Struct.pick(ImportError.fields, ['issues', 'message', 'reason']))
						)(error, {status: retryable(error) ? 503 : 422})
				}),
				Effect.catchTag('HttpBodyError', cause =>
					Effect.as(
						Effect.logWarning('Trips could not encode its reply to Share', cause),
						HttpServerResponse.empty({status: 500})
					)
				),
				Effect.withSpan('Trips.share')
			)
		),
		// The trip a share became, for the sheet to show in the ticket's place. The codes stay on the iPhone; the text beside them tells whose each one is.
		route.member(
			'POST',
			'/share/card',
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				const userId = (yield* CurrentUser).id
				const tickets = yield* Schema.decodeUnknownEffect(SharedTickets)(yield* request.json)
				const shares = Option.all(
					yield* Effect.forEach(tickets, sent => flights.shared(userId, sent.id), {concurrency: 1})
				)
				if (Option.isNone(shares)) return HttpServerResponse.empty({status: 404})
				const card = sharedCard(
					Array.zipWith(shares.value, tickets, (share, sent) => ({
						cancelled: share.receipt.cancelled,
						served: share.served,
						texts: sent.texts
					})),
					yield* flights.list,
					yield* DateTime.now
				)
				if (Option.isNone(card)) return HttpServerResponse.empty({status: 404})
				return yield* HttpServerResponse.schemaJson(TripCard)(card.value)
			}).pipe(
				Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(IMAGE_BYTES)),
				Effect.catchTags({
					FlightsError: error => Effect.succeed(HttpServerResponse.text(error.message, {status: 503})),
					HttpServerError: () => Effect.succeed(HttpServerResponse.empty({status: 400})),
					ImportError: error => Effect.succeed(HttpServerResponse.text(error.message, {status: 503})),
					SchemaError: () => Effect.succeed(HttpServerResponse.empty({status: 400}))
				}),
				Effect.withSpan('Trips.shareCard')
			)
		),
		// The share sheet's Undo for every ticket it sent: what they added goes, and a reading still underway never lands.
		route.member(
			'POST',
			'/share/undo',
			Effect.gen(function* () {
				const request = yield* HttpServerRequest.HttpServerRequest
				const ids = yield* Schema.decodeUnknownEffect(Schema.Array(ImportId))(yield* request.json)
				return yield* HttpServerResponse.schemaJson(UndoneShare)(yield* flights.undo((yield* CurrentUser).id, ids))
			}).pipe(
				Effect.catchTags({
					FlightsError: error => Effect.succeed(HttpServerResponse.text(error.message, {status: 422})),
					HttpServerError: () => Effect.succeed(HttpServerResponse.empty({status: 400})),
					ImportError: error => Effect.succeed(HttpServerResponse.text(error.message, {status: 503})),
					SchemaError: () => Effect.succeed(HttpServerResponse.text('Share IDs are required.', {status: 400}))
				}),
				Effect.withSpan('Trips.undoShare')
			)
		)
	])
)
