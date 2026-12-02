import {ByteSize, Effect, Match, Option, Record, String, pipe} from 'effect'
import type {SchemaIssue} from 'effect'

import {HttpIncomingMessage, HttpRouter, HttpServerRequest, HttpServerResponse} from 'effect/http'

import {CurrentUser} from '@deslop/runtime/shared/auth'

import {FlightsError, FlightsRpcs, IMAGE_BYTES, ImportReceipt, TicketSource} from './contract.ts'
import type {BookingSource} from './import.ts'
import {passText} from './pkpass.ts'
import {Flights} from './server.ts'

export const flightsHandlers = FlightsRpcs.toLayer(
	Effect.map(Flights, flights => ({
		'flights.events': () => flights.events,
		'flights.remove': request => flights.remove(request.id),
		'flights.save': request =>
			Effect.flatMap(CurrentUser, user => flights.save(user.id, Effect.succeed({source: request}), 'foreground')),
		'travel.set': request => flights.setTravel(request)
	}))
)

function ticket(made: Effect.Effect<TicketSource, SchemaIssue.Issue>) {
	return Effect.mapBoth(made, {
		onFailure: cause => FlightsError.make({cause, message: 'The ticket is empty or too large.'}),
		onSuccess: source => ({source}) satisfies BookingSource
	})
}

const shareSources: Record.ReadonlyRecord<string, (bytes: Uint8Array) => Effect.Effect<BookingSource, FlightsError>> = {
	'application/pdf': bytes => ticket(TicketSource.cases.pdf.makeEffect({pdf: bytes})),
	'application/vnd.apple.pkpass': Effect.fnUntraced(function* (bytes) {
		const pass = yield* passText(bytes)
		return {...(yield* ticket(TicketSource.cases.text.makeEffect({text: pass.text}))), walletPass: pass.boardingPass}
	}),
	'image/jpeg': bytes => ticket(TicketSource.cases.image.makeEffect({image: bytes})),
	'text/plain': bytes => ticket(TicketSource.cases.text.makeEffect({text: new TextDecoder().decode(bytes)}))
}

export const flightsHttp = HttpRouter.use(
	Effect.fnUntraced(function* (router) {
		const flights = yield* Flights
		yield* router.add(
			'POST',
			'/share',
			pipe(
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
						pipe(
							request.arrayBuffer,
							Effect.map(buffer => new Uint8Array(buffer)),
							Effect.flatMap(source)
						),
						'share'
					)
					return yield* HttpServerResponse.schemaJson(ImportReceipt)(result.receipt)
				}),
				Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(IMAGE_BYTES)),
				Effect.catchTags({
					// oxlint-disable-next-line eslint-js/no-restricted-syntax -- FlightsError already supplies safe copy; its cause never goes to Share.
					FlightsError: error => Effect.succeed(HttpServerResponse.jsonUnsafe({message: error.message}, {status: 422})),
					HttpBodyError: cause =>
						Effect.as(
							Effect.logWarning('Trips could not encode the booking receipt', cause),
							HttpServerResponse.empty({status: 500})
						),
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
					ImportError: error =>
						Effect.succeed(
							HttpServerResponse.jsonUnsafe(
								// oxlint-disable-next-line eslint-js/no-restricted-syntax -- Only the typed issues and their safe summary cross the share boundary.
								{issues: error.issues, message: error.message, reason: error.reason},
								{status: 422}
							)
						)
				}),
				Effect.withSpan('Trips.share')
			)
		)
	})
)
