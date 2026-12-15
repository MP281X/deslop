import {ByteSize, Effect, Match, Metric, Option, Predicate, Record, Schema, String, Struct, pipe} from 'effect'
import type {SchemaIssue} from 'effect'

import {HttpIncomingMessage, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CurrentUser} from '@deslop/runtime/shared/auth'
import {counted} from '@deslop/runtime/shared/metrics'

import {FlightsError, FlightsRpcs, IMAGE_BYTES, ImportId, ImportError, ImportReceipt, TicketSource} from './contract.ts'
import type {BookingUpload} from './contract.ts'
import {BookingSource, retryable} from './import.ts'
import {passBooking} from './pkpass.ts'
import {Flights} from './server.ts'

// Booking imports by channel and how they ended.
const imports = Metric.counter('trips.imports', {description: 'Booking imports by channel and outcome'})

// A Wallet pass chosen on the web goes through the same pass reader as one shared from the iPhone.
function uploaded(source: BookingUpload) {
	if (Predicate.isTagged(source, 'pass')) return passBooking(source.pass)
	return Effect.succeed(BookingSource.cases.read.make({source, walletPass: false}))
}

function uploadIdentity(request: {readonly id: ImportId; readonly source: BookingUpload}) {
	return {
		bytes: Predicate.isTagged(request.source, 'pass')
			? request.source.pass
			: TicketSource.match(request.source, {
					image: item => item.image,
					pdf: item => item.pdf,
					text: item => new TextEncoder().encode(item.text)
				}),
		id: request.id,
		type: request.source._tag
	}
}

export const flightsHandlers = FlightsRpcs.toLayer(
	Effect.map(Flights, flights => ({
		'flights.document': request => flights.document(request.id),
		'flights.events': () => flights.events,
		'flights.remove': request => flights.remove(request.id),
		'flights.save': request =>
			counted(
				imports,
				outcome => ({channel: 'foreground', outcome}),
				Effect.flatMap(CurrentUser, user =>
					flights.save(user.id, uploaded(request.source), 'foreground', Option.some(uploadIdentity(request)))
				)
			)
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
					flights.save((yield* CurrentUser).id, source(bytes), 'share', Option.some({bytes, id, type}))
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
					// Share keeps a 5xx for Retry and lets a 4xx go as the ticket's own refusal.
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
		)
	])
)
