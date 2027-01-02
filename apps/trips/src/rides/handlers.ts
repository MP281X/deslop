import {
	Array,
	ByteSize,
	Cache,
	Effect,
	Exit,
	Match,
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

import {checkShareOwner, route} from '@deslop/runtime/server/auth'
import {layerHttp} from '@deslop/runtime/server/http'
import {answered} from '@deslop/runtime/shared/spans'

import type {DocumentId} from './contract.ts'
import {RidesError, RidesRpcs, IMAGE_BYTES, ImportId, Mode, RideId, TicketSource} from './contract.ts'
import {BookingSource} from './import.ts'
import {passBooking} from './pkpass.ts'
import {Rides} from './server.ts'
import {placeAndDay, titleOf} from './shared.ts'

import {boardingPages} from '#tickets/render.ts'

export const ridesHandlers = RidesRpcs.toLayer(
	Effect.gen(function* () {
		const rides = yield* Rides
		// A photo is drawn once a day, in memory only.
		const pages = yield* Cache.makeWith((id: DocumentId) => Effect.flatMap(rides.document(id), boardingPages), {
			capacity: 8,
			timeToLive: drawn => (Exit.isSuccess(drawn) && Array.some(drawn.value, Struct.get('photo')) ? '1 day' : 0)
		})
		return {
			'rides.document': request => rides.document(request.id),
			// Read first, so one deleted since is gone here too.
			'rides.pages': request => Effect.andThen(rides.document(request.id), Cache.get(pages, request.id)),
			'rides.remove': request => rides.remove(request.id),
			'rides.watch': () => rides.watch
		}
	})
)

function ticket(made: Effect.Effect<TicketSource, SchemaIssue.Issue>) {
	return Effect.mapBoth(made, {
		onFailure: cause =>
			answered(RidesError.make({cause: Option.some(cause), message: 'The ticket is empty or too large.'})),
		onSuccess: source => BookingSource.cases.read.make({source, walletPass: false})
	})
}

export const CaptionedImage = Schema.fromJsonString(
	Schema.Struct({
		image: Schema.Uint8ArrayFromBase64.check(Schema.isMinLength(1), Schema.isMaxLength(IMAGE_BYTES)),
		text: TicketSource.cases.text.fields.text
	})
)

const shareSources: Record.ReadonlyRecord<string, (bytes: Uint8Array) => Effect.Effect<BookingSource, RidesError>> = {
	'application/json': bytes =>
		Effect.mapBoth(Schema.decodeEffect(CaptionedImage)(new TextDecoder().decode(bytes)), {
			onFailure: cause => RidesError.make({cause: Option.some(cause), message: 'The shared image or text is invalid.'}),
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

// A refusal is encoded from the failure's message alone, so Share gets its safe copy and never its cause.
const refused = HttpServerResponse.schemaJson(Schema.Struct(Struct.pick(RidesError.fields, ['message'])))

// The rides a share is for, soonest first, as the iPhone names them until the board has them.
const landed = HttpServerResponse.schemaJson(
	Schema.Struct({
		rides: Schema.Array(Schema.Struct({id: RideId, mode: Mode, place: Schema.String, title: Schema.String}))
	})
)

export const ridesHttp = layerHttp(
	Effect.map(Rides, rides => [
		route.user(
			'POST',
			'/share',
			Effect.gen(function* () {
				const mismatch = yield* checkShareOwner
				if (Option.isSome(mismatch)) return mismatch.value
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
				const saved = yield* rides.save(id, source(bytes))
				return yield* landed({
					rides: Array.map(saved, ride => ({
						...Struct.pick(ride, ['id', 'mode']),
						place: placeAndDay(ride),
						title: titleOf(ride)
					}))
				})
			}).pipe(
				Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(IMAGE_BYTES)),
				Effect.catchTags({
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
					// The iPhone keeps a share that failed here and sends it again; one the ticket is to blame for it does not.
					ImportError: error => refused(error, {status: 503}),
					RidesError: error => refused(error, {status: 422})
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
