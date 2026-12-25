// The clay figures as the graphics chip takes them. One file holds several shapes: how long the list is, the list, then the bytes. Written by src/sculpt, packed with gzip.
import {
	Effect,
	FiberSet,
	Function,
	MutableHashMap,
	MutableHashSet,
	Option,
	Record,
	Schedule,
	Schema,
	pipe
} from 'effect'

import {HttpClient, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import {CORNERS, TRIANGLES, Unpacking} from './pack.ts'

// Where a shape's corners (`v`) and triangles (`i`) begin, how many triangle corners it has (`n`, the first `skin` of them on the outside), and how large one step of its numbers is (`k`).
class Entry extends Schema.Class<Entry, {readonly brand: unique symbol}>('ride/Figures/Entry')({
	bones: Schema.Array(Schema.Int).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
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
	// Which bone each piece hangs on, and four numbers a piece: its place and its size.
	readonly bones: readonly number[]
	readonly centres: readonly number[]
	readonly corners: Uint8Array<ArrayBuffer>
	readonly count: number
	readonly grain: number
	readonly marks: number
	readonly outside: number
	readonly triangles: Uint8Array<ArrayBuffer>
}

export class Figures {
	private readonly files = MutableHashMap.empty<string, Readonly<Record<string, Skin>>>()
	private readonly wanted = MutableHashSet.empty<string>()
	private readonly fetch: (figure: string) => void

	constructor(fetch: (figure: string) => void = Function.constVoid) {
		this.fetch = fetch
	}

	// It will be needed soon.
	want(figure: string) {
		if (MutableHashSet.has(this.wanted, figure)) return
		MutableHashSet.add(this.wanted, figure)
		this.fetch(figure)
	}

	take(figure: string, shapes: Readonly<Record<string, Skin>>) {
		MutableHashSet.add(this.wanted, figure)
		MutableHashMap.set(this.files, figure, shapes)
	}

	// None as long as it has not come.
	shape(figure: string, name: string) {
		return pipe(
			this.files,
			MutableHashMap.get(figure),
			Option.flatMap(shapes => Record.get(shapes, name))
		)
	}
}

// Every file in src/figures, by its name.
const FILES = import.meta.glob<string>('../figures/*.bin', {eager: true, import: 'default', query: '?url'})

// A large figure would hold up a picture, so it is done a little at a time.
const laid = Effect.fnUntraced(function* (unpacking: Unpacking) {
	while (unpacking.step(16_384)) yield* Effect.yieldNow
	return unpacking.bytes
})

const skinOf = Effect.fnUntraced(function* (bytes: ArrayBuffer, start: number, entry: Entry) {
	const corners = yield* laid(new Unpacking(new Uint8Array(bytes, start + entry.v, entry.i - entry.v), CORNERS))
	const triangles = yield* laid(new Unpacking(new Uint8Array(bytes, start + entry.i, entry.n * 2), TRIANGLES))
	return {
		bones: entry.bones,
		centres: entry.centres,
		corners,
		count: entry.n,
		grain: entry.k,
		// The marks painted on a skin come last, after its loose strokes. They are fans: every triangle begins at the same corner as one beside it.
		marks:
			3 +
			new Uint16Array(triangles.buffer).findLastIndex(
				(corner, n, all) => n % 3 === 0 && (n < entry.skin || (corner !== all[n + 3] && corner !== all[n - 3]))
			),
		outside: entry.skin,
		triangles
	} satisfies Skin
})

const read = Effect.fnUntraced(function* (response: HttpClientResponse.HttpClientResponse) {
	const packed = yield* Effect.flatMap(HttpClientResponse.filterStatusOk(response), ok => ok.arrayBuffer)
	const bytes = yield* Effect.tryPromise({
		catch: cause => FigureError.make({cause}),
		try: () => new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
	})
	const start = 4 + new DataView(bytes).getUint32(0, true)
	const entries = yield* pipe(
		new Uint8Array(bytes, 4, start - 4),
		words => new TextDecoder().decode(words),
		Schema.decodeEffect(Schema.fromJsonString(Schema.Record(Schema.String, Entry)))
	)
	return yield* Effect.all(
		Record.map(entries, entry => skinOf(bytes, start, entry)),
		{concurrency: 1}
	)
})

const load = Effect.fnUntraced(function* (figure: string) {
	const file = yield* pipe(FILES, Record.get(`../figures/${figure}.bin`), Effect.fromOption)
	return yield* fetchDecoded(HttpClientRequest.get(file), read, '30 seconds')
})

// The riders and the land are there from the start. A giant is fetched once it is coming, and again if that fails.
export const loadFigures = Effect.fn('Figures.load')(function* () {
	const run = yield* FiberSet.makeRuntime<HttpClient.HttpClient>()
	const figures = new Figures(figure => {
		run(
			load(figure).pipe(
				Effect.retry({schedule: Schedule.spaced('3 seconds'), times: 200, while: HttpClient.isTransientError}),
				Effect.map(shapes => {
					figures.take(figure, shapes)
				}),
				Effect.ignore({log: 'Warn', message: 'A giant did not come'})
			)
		)
	})
	const [rider, scenery] = yield* Effect.all([load('rider'), load('scenery')], {concurrency: 'unbounded'})
	figures.take('rider', rider)
	figures.take('scenery', scenery)
	return figures
})
