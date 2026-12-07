import {ByteSize, Effect, Match, Option, Record, Schema, String, Struct, pipe} from 'effect'
import type {SchemaIssue} from 'effect'

import {HttpIncomingMessage, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {CurrentUser} from '@deslop/runtime/shared/auth'

import {FlightsError, FlightsRpcs, IMAGE_BYTES, ImportError, ImportReceipt, TicketSource} from './contract.ts'
import type {BookingSource} from './import.ts'
import {passText} from './pkpass.ts'
import {Flights} from './server.ts'

export const flightsHandlers = FlightsRpcs.toLayer(
	Effect.map(Flights, flights => ({
		'flights.events': () => flights.events,
		'flights.remove': request => flights.remove(request.id),
		'flights.save': request =>
			Effect.flatMap(CurrentUser, user =>
				flights.save(user.id, Effect.succeed({source: request, walletPass: false}), 'foreground')
			),
		'travel.set': request => flights.setTravel(request)
	}))
)

function ticket(made: Effect.Effect<TicketSource, SchemaIssue.Issue>) {
	return Effect.mapBoth(made, {
		onFailure: cause => FlightsError.make({cause: Option.some(cause), message: 'The ticket is empty or too large.'}),
		onSuccess: source => ({source, walletPass: false}) satisfies BookingSource
	})
}

// A refusal is encoded from the failure through these fields, so Share gets its safe copy and never its cause.
type FlightsRefusal = typeof FlightsRefusal.Type
const FlightsRefusal = Schema.Struct(Struct.pick(FlightsError.fields, ['message']))
type ImportRefusal = typeof ImportRefusal.Type
const ImportRefusal = Schema.Struct(Struct.pick(ImportError.fields, ['issues', 'message', 'reason']))

const shareSources: Record.ReadonlyRecord<string, (bytes: Uint8Array) => Effect.Effect<BookingSource, FlightsError>> = {
	'application/pdf': bytes => ticket(TicketSource.cases.pdf.makeEffect({pdf: bytes})),
	'application/vnd.apple.pkpass': Effect.fnUntraced(function* (bytes) {
		const pass = yield* passText(bytes)
		return {...(yield* ticket(TicketSource.cases.text.makeEffect({text: pass.text}))), walletPass: pass.boardingPass}
	}),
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

				const source = Option.getOrUndefined(
					Record.get(shareSources, String.trim(String.split(request.headers['content-type'] ?? '', ';')[0]))
				)
				if (source === undefined) {
					return HttpServerResponse.text('Share booking text, an image, a PDF or a Wallet pass.', {status: 415})
				}

				const result = yield* flights.save(
					(yield* CurrentUser).id,
					request.arrayBuffer.pipe(
						Effect.map(buffer => new Uint8Array(buffer)),
						Effect.flatMap(source)
					),
					'share'
				)
				return yield* HttpServerResponse.schemaJson(ImportReceipt)(result.receipt)
			}).pipe(
				Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(IMAGE_BYTES)),
				Effect.catchTags({
					FlightsError: error => HttpServerResponse.schemaJson(FlightsRefusal)(error, {status: 422}),
					HttpServerError: error =>
						Effect.succeed(
							pipe(
								Match.value(error.reason),
								Match.when({reason: 'BodyTooLarge'}, () =>
									HttpServerResponse.text('The ticket is too large.', {status: 413})
								),
								Match.orElse(() => HttpServerResponse.text('The ticket could not be read.', {status: 400}))
							)
						),
					ImportError: error => HttpServerResponse.schemaJson(ImportRefusal)(error, {status: 422})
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
