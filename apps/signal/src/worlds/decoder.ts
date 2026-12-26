// Runs beside the page: a picture file becomes pixels and all their smaller sizes, ready for the graphics chip.
import {Array, Effect, Layer, Option, Predicate, Schema, Stream, Struct, Tuple, pipe} from 'effect'

import {FetchHttpClient} from 'effect/http'

import {fetchFile} from './files.ts'
import type {Decoding} from './lanes.ts'
import {Light, halved, plainMean, sizesFrom} from './mipmaps.ts'
import type {Pixels} from './mipmaps.ts'
import pressUrl from './press.wasm?url'

// A stroke is never far away.
const BRUSH_LEVELS = 4

// What press.c offers, compiled with `clang --target=wasm32 -O3 -msimd128 -ffast-math -nostdlib -Wl,--no-entry
// -Wl,--export=room -Wl,--export=pressed -Wl,--export=press -Wl,-s press.c -o press.wasm`.
class Press extends Schema.Class<Press, {readonly brand: unique symbol}>('worlds/Press')({
	memory: Schema.instanceOf(WebAssembly.Memory),
	press: Schema.declare((value): value is (width: number, height: number) => number => Predicate.isFunction(value)),
	pressed: Schema.declare((value): value is () => number => Predicate.isFunction(value)),
	room: Schema.declare((value): value is () => number => Predicate.isFunction(value))
}) {}

const loadPress = Effect.gen(function* () {
	const file = yield* fetchFile(pressUrl)
	const made = yield* Effect.promise(() => WebAssembly.instantiate(file))
	return yield* Schema.decodeUnknownEffect(Press)(made.instance.exports)
})

// To a quarter of the memory (ASTC 4x4), the smaller sizes included.
function pressPixels(press: Press, pixels: Pixels, asked: Decoding) {
	new Uint8Array(press.memory.buffer, press.room(), pixels.length).set(pixels)
	press.press(asked.width, asked.height)
	const sizes = Array.unfold(
		Option.some({at: press.pressed(), size: {height: asked.height, width: asked.width}}),
		from =>
			Option.map(from, one => {
				const length = Math.ceil(one.size.width / 4) * Math.ceil(one.size.height / 4) * 16
				const next = Option.map(halved(one.size), size => ({at: one.at + length, size}))
				return Tuple.make(Uint8Array.from(new Uint8Array(press.memory.buffer, one.at, length)), next)
			})
	)
	return asked.kind === 'sky' ? Array.take(sizes, 1) : sizes
}

class Decoder {
	private readonly context: OffscreenCanvasRenderingContext2D
	private readonly light = new Light()
	private readonly press: typeof loadPress

	constructor(context: OffscreenCanvasRenderingContext2D, press: Decoder['press']) {
		this.context = context
		this.press = press
	}

	decode(asked: Decoding) {
		return pipe(
			Effect.promise(() => createImageBitmap(asked.blob, {colorSpaceConversion: 'none', premultiplyAlpha: 'none'})),
			Effect.map(picture => {
				// The brush's file holds three pictures one below the other, of which one channel counts.
				const layers = Array.makeBy(asked.kind === 'brush' ? 3 : 1, layer => this.pixelsOf(picture, asked, layer))
				picture.close()
				return layers
			}),
			Effect.flatMap(layers =>
				asked.isPressed
					? Effect.map(this.press, press => Array.map(layers, pixels => pressPixels(press, pixels, asked)))
					: Effect.succeed(Array.map(layers, pixels => this.sizesOf(pixels, asked)))
			)
		)
	}

	private pixelsOf(picture: ImageBitmap, asked: Decoding, layer: number) {
		const size = [asked.width, asked.height] as const
		if (this.context.canvas.width !== asked.width || this.context.canvas.height !== asked.height) {
			this.context.canvas.width = asked.width
			this.context.canvas.height = asked.height
		}
		this.context.globalCompositeOperation = 'copy'
		this.context.imageSmoothingQuality = 'high'
		if (asked.kind === 'colour') this.context.drawImage(picture, 0, 0, ...size)
		else this.context.drawImage(picture, 0, asked.height * layer, ...size, 0, 0, ...size)
		const read = new Uint8Array(this.context.getImageData(0, 0, ...size).data.buffer)
		if (asked.kind !== 'brush') return read
		return Uint8Array.from({length: asked.width * asked.height}, (_, index) => read[index * 4] ?? 0)
	}

	private sizesOf(pixels: Pixels, asked: Decoding) {
		const first = {height: asked.height, pixels, width: asked.width}
		if (asked.kind === 'sky') return [pixels]
		if (asked.kind === 'brush') return Array.take(sizesFrom(first, 1, plainMean), BRUSH_LEVELS)
		return sizesFrom(first, 4, asked.kind === 'colour' ? this.light.mean : plainMean)
	}
}

// oxlint-disable-next-line @deslop/lint/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
pipe(
	Layer.effectDiscard(
		Effect.gen(function* () {
			const context = yield* pipe(
				new OffscreenCanvas(1, 1).getContext('2d', {willReadFrequently: true}),
				Option.fromNullOr,
				Effect.fromOption
			)
			const decoder = new Decoder(context, yield* Effect.cached(loadPress))
			yield* Stream.runForEach(Stream.fromEventListener<MessageEvent<Decoding>>(self, 'message'), event =>
				Effect.map(decoder.decode(event.data), layers => {
					postMessage(layers, {transfer: Array.map(Array.flatten(layers), Struct.get('buffer'))})
				})
			)
		})
	),
	Layer.provide(FetchHttpClient.layer),
	Layer.launch,
	Effect.runFork
)
