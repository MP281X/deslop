// The clay figures as the graphics chip takes them. One file holds several shapes: how long the list is, the list, then the bytes. Written by src/sculpt, packed with gzip.
import {Effect, Option, Record, Schema, pipe} from 'effect'

import {HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

// Where a shape's corners (`v`) and triangles (`i`) begin, how many triangle corners it has (`n`, the first `skin` of them on the outside), and how large one step of its numbers is (`k`).
class Entry extends Schema.Class<Entry, {readonly brand: unique symbol}>('ride/Figures/Entry')({
	centres: Schema.Array(Schema.Finite).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
	i: Schema.Int,
	k: Schema.Finite,
	n: Schema.Int,
	skin: Schema.Int,
	v: Schema.Int
}) {}

class FigureError extends Schema.TaggedError<FigureError, {readonly brand: unique symbol}>()('FigureError', {
	cause: Schema.Defect()
}) {}

export type Skin = {
	readonly centres: readonly number[]
	readonly corners: Uint8Array<ArrayBuffer>
	readonly count: number
	readonly grain: number
	readonly marks: number
	readonly outside: number
	readonly triangles: Uint8Array<ArrayBuffer>
}

export class Figures {
	private readonly files: Readonly<Record<string, Readonly<Record<string, Skin>>>>

	constructor(files: Readonly<Record<string, Readonly<Record<string, Skin>>>> = {}) {
		this.files = files
	}

	shape(figure: string, name: string) {
		return pipe(
			this.files,
			Record.get(`../figures/${figure}.bin`),
			Option.flatMap(shapes => Record.get(shapes, name))
		)
	}
}

// Every file in src/figures, by its name.
const FILES = import.meta.glob<string>('../figures/*.bin', {eager: true, import: 'default', query: '?url'})

// The marks painted on a skin come last, after its loose strokes. They are fans: one corner begins triangle after triangle.
function marksFrom(triangles: Uint16Array<ArrayBuffer>, skin: number) {
	const from = triangles.findIndex(
		(corner, n) => n >= skin && n % 3 === 0 && corner === triangles[n + 3] && corner === triangles[n + 6]
	)
	return from === -1 ? triangles.length : from
}

const read = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
	const packed = yield* Effect.flatMap(HttpClientResponse.filterStatusOk(response), ok => ok.arrayBuffer)
	const bytes = yield* Effect.tryPromise({
		catch: cause => FigureError.make({cause}),
		try: () => new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
	})
	const start = 4 + new DataView(bytes).getUint32(0, true)
	return yield* pipe(
		new Uint8Array(bytes, 4, start - 4),
		words => new TextDecoder().decode(words),
		Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Entry))),
		Effect.map(
			Record.map(
				entry =>
					({
						centres: entry.centres,
						corners: new Uint8Array(bytes, start + entry.v, entry.i - entry.v),
						count: entry.n,
						grain: entry.k,
						marks: marksFrom(new Uint16Array(bytes, start + entry.i, entry.n), entry.skin),
						outside: entry.skin,
						triangles: new Uint8Array(bytes, start + entry.i, entry.n * 2)
					}) satisfies Skin
			)
		)
	)
})

// All of them, or none: a rider without a giant is no game.
export const loadFigures = Effect.fn('Figures.load')(function* () {
	const files = yield* Effect.all(
		Record.map(FILES, file => fetchDecoded(HttpClientRequest.get(file), read, '30 seconds')),
		{concurrency: 'unbounded'}
	)
	return new Figures(files)
})
