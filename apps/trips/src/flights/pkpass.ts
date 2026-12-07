import {Effect, Function, Match, Option, Schema, Stream, pipe} from 'effect'

import {Zip} from 'effect/encoding'

import {FlightsError} from './contract.ts'

const MAX_PASS_BYTES = 240_000

export const passText = Effect.fn('Flights.passText')(function* (bytes: Uint8Array) {
	const read = yield* Stream.make(bytes).pipe(
		Stream.pipeThroughChannel(Zip.decode()),
		Stream.filter(entry => entry.header.path === 'pass.json'),
		// A body is read before the next entry is pulled, and counted, since a deflated entry may carry no size.
		Stream.mapEffect(entry =>
			entry.body.pipe(
				Stream.mapAccumEffect(Function.constant(0), (total, chunk) =>
					(entry.header.size ?? 0) > MAX_PASS_BYTES || total + chunk.length > MAX_PASS_BYTES
						? Effect.fail(FlightsError.make({cause: Option.none(), message: 'The Wallet pass is too large.'}))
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
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass has no pass.json.'})
	}
	const pass = yield* pipe(
		read.value,
		Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))),
		Effect.mapError(cause =>
			FlightsError.make({cause: Option.some(cause), message: 'The Wallet pass JSON could not be read.'})
		)
	)
	// The archive's boarding-pass style, not its MIME type, is positive evidence.
	return {
		boardingPass: Schema.is(Schema.Struct({boardingPass: Schema.Record(Schema.String, Schema.Json)}))(pass),
		text: read.value
	}
})
