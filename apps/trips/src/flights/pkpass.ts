import {promisify} from 'node:util'
import {inflateRaw} from 'node:zlib'

import {Array, Effect, Match, Number, Option, Schema, pipe} from 'effect'

import {FlightsError} from './contract.ts'

const MAX_PASS_BYTES = 240_000
const inflate = promisify(inflateRaw)

export const passText = Effect.fn('Flights.passText')(function* (bytes: Uint8Array) {
	const zip = Buffer.from(bytes)
	if (zip.length < 22) {
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass is not a ZIP archive.'})
	}
	const end = yield* pipe(
		zip.length - 21,
		Number.min(65_536),
		Array.makeBy(index => zip.length - 22 - index),
		Array.findFirst(
			offset => zip.readUInt32LE(offset) === 0x06_05_4b_50 && offset + 22 + zip.readUInt16LE(offset + 20) === zip.length
		),
		Effect.fromOption,
		Effect.mapError(() => FlightsError.make({cause: Option.none(), message: 'The Wallet pass is not a ZIP archive.'}))
	)
	if (zip.readUInt16LE(end + 4) !== 0 || zip.readUInt16LE(end + 6) !== 0) {
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass spans multiple archives.'})
	}
	const directoryStart = zip.readUInt32LE(end + 16)
	const directoryEnd = directoryStart + zip.readUInt32LE(end + 12)
	if (directoryEnd > end) {
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass directory is invalid.'})
	}
	const count = zip.readUInt16LE(end + 10)
	if (count === 0) return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass has no pass.json.'})

	const offset = Option.getOrUndefined(
		(yield* Effect.reduce(
			Array.range(1, count),
			() => ({offset: directoryStart, pass: Option.none<number>()}),
			Effect.fnUntraced(function* (entry) {
				if (entry.offset + 46 > directoryEnd || zip.readUInt32LE(entry.offset) !== 0x02_01_4b_50) {
					return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass directory is invalid.'})
				}
				const nameLength = zip.readUInt16LE(entry.offset + 28)
				const next =
					entry.offset + 46 + nameLength + zip.readUInt16LE(entry.offset + 30) + zip.readUInt16LE(entry.offset + 32)
				if (next > directoryEnd) {
					return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass directory is invalid.'})
				}
				if (
					Option.isNone(entry.pass) &&
					zip.toString('utf8', entry.offset + 46, entry.offset + 46 + nameLength) === 'pass.json'
				) {
					return {offset: next, pass: Option.some(entry.offset)}
				}
				return {offset: next, pass: entry.pass}
			})
		)).pass
	)
	if (offset === undefined) {
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass has no pass.json.'})
	}
	const method = zip.readUInt16LE(offset + 10)
	const compressed = zip.readUInt32LE(offset + 20)
	const size = zip.readUInt32LE(offset + 24)
	const local = zip.readUInt32LE(offset + 42)
	// oxlint-disable-next-line eslint/no-bitwise -- a ZIP entry keeps its encryption flag in bit 0 of its flags.
	if ((zip.readUInt16LE(offset + 8) & 1) !== 0 || size > MAX_PASS_BYTES) {
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass is encrypted or too large.'})
	}
	if (local + 30 > directoryStart || zip.readUInt32LE(local) !== 0x04_03_4b_50) {
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass file header is invalid.'})
	}
	const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
	if (start + compressed > directoryStart) {
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass file is truncated.'})
	}
	const encoded = zip.subarray(start, start + compressed)
	const decoded = yield* pipe(
		Match.value(method),
		Match.when(0, () => Effect.succeed(encoded)),
		Match.when(8, () =>
			Effect.tryPromise({
				catch: cause =>
					FlightsError.make({cause: Option.some(cause), message: 'The Wallet pass could not be inflated.'}),
				try: () => inflate(encoded, {maxOutputLength: MAX_PASS_BYTES})
			})
		),
		Match.orElse(() =>
			FlightsError.make({cause: Option.none(), message: 'The Wallet pass compression is unsupported.'})
		)
	)
	if (decoded.length !== size) {
		return yield* FlightsError.make({cause: Option.none(), message: 'The Wallet pass file size is invalid.'})
	}
	const text = decoded.toString('utf8')
	const pass = yield* pipe(
		text,
		Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))),
		Effect.mapError(cause =>
			FlightsError.make({cause: Option.some(cause), message: 'The Wallet pass JSON could not be read.'})
		)
	)
	// The archive's boarding-pass style, not its MIME type, is positive evidence.
	return {boardingPass: Schema.is(Schema.Struct({boardingPass: Schema.Record(Schema.String, Schema.Json)}))(pass), text}
})
