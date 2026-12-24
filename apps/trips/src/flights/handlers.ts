import {ByteSize, Effect, Match, Option, Predicate, Record, Schema, String, Struct, pipe} from 'effect'
import type {SchemaIssue} from 'effect'

import {HttpIncomingMessage, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CurrentUser} from '@deslop/runtime/shared/auth'

import {FlightsError, FlightsRpcs, IMAGE_BYTES, ImportId, ImportError, SavedImport, TicketSource} from './contract.ts'
import {BookingSource, retryable} from './import.ts'
import {passBooking} from './pkpass.ts'
import {Flights} from './server.ts'

import {boardingPages} from '#tickets/render.ts'

export const flightsHandlers = FlightsRpcs.toLayer(
	Effect.map(Flights, flights => ({
		'flights.document': request => flights.document(request.id),
		'flights.pages': request => Effect.flatMap(flights.document(request.id), boardingPages),
		'flights.remove': request => flights.remove(request.id),
		'flights.watch': () => flights.watch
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
				const source = pipe(
					String.split(request.headers['content-type'] ?? '', ';')[0],
					String.trim,
					type => Record.get(shareSources, type),
					Option.getOrUndefined
				)
				if (Predicate.isUndefined(source)) {
					return HttpServerResponse.text('Share booking text, an image, a PDF or a Wallet pass.', {status: 415})
				}

				const id = Option.getOrUndefined(Schema.decodeUnknownOption(ImportId)(request.headers['idempotency-key']))
				if (Predicate.isUndefined(id)) return HttpServerResponse.text('A share ID is required.', {status: 400})
				const bytes = new Uint8Array(yield* request.arrayBuffer)
				const saved = yield* flights.save((yield* CurrentUser).id, id, source(bytes))
				return yield* HttpServerResponse.schemaJson(
					Schema.Struct(Struct.pick(SavedImport.fields, ['unmatchedCancellations']))
				)(saved)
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
						HttpServerResponse.schemaJson(Schema.Struct(Struct.pick(ImportError.fields, ['message'])))(error, {
							status: retryable(error) ? 503 : 422
						})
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
