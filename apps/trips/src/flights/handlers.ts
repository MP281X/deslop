import {ByteSize, Effect, Match, Option, String, pipe} from 'effect'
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

export const flightsHttp = HttpRouter.use(router =>
	Effect.gen(function* () {
		const flights = yield* Flights
		yield* router.add(
			'POST',
			'/share',
			pipe(
				Effect.gen(function* () {
					const request = yield* HttpServerRequest.HttpServerRequest
					// The type decides before the body is read, so an unsupported share is refused without buffering it.
					return yield* pipe(
						Match.value(pipe(request.headers['content-type'] ?? '', String.split(';'), parts => String.trim(parts[0]))),
						Match.when('application/pdf', () =>
							Option.some((bytes: Uint8Array) => ticket(TicketSource.cases.pdf.makeEffect({pdf: bytes})))
						),
						Match.when('image/jpeg', () =>
							Option.some((bytes: Uint8Array) => ticket(TicketSource.cases.image.makeEffect({image: bytes})))
						),
						Match.when('application/vnd.apple.pkpass', () =>
							Option.some((bytes: Uint8Array) =>
								Effect.flatMap(passText(bytes), pass =>
									Effect.map(ticket(TicketSource.cases.text.makeEffect({text: pass.text})), input => ({
										...input,
										walletPass: pass.boardingPass
									}))
								)
							)
						),
						Match.when('text/plain', () =>
							Option.some((bytes: Uint8Array) =>
								ticket(TicketSource.cases.text.makeEffect({text: new TextDecoder().decode(bytes)}))
							)
						),
						Match.orElse(() => Option.none()),
						Option.match({
							onNone: () =>
								Effect.succeed(
									HttpServerResponse.text('Share booking text, an image, a PDF or a Wallet pass.', {status: 415})
								),
							onSome: source =>
								Effect.gen(function* () {
									const input = Effect.flatMap(request.arrayBuffer, buffer => source(new Uint8Array(buffer)))
									const result = yield* flights.save((yield* CurrentUser).id, input, 'share')
									return yield* HttpServerResponse.schemaJson(ImportReceipt)(result.receipt)
								})
						})
					)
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
