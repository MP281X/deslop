// The packer's other half: a small program that turns what was sent into pictures and bodies as the graphics chip wants them.
import {Array, Effect, MutableRef, Option, Predicate, pipe} from 'effect'

export class PressError {
	readonly _tag = 'PressError'
	readonly message: string
	constructor(options: {readonly message: string}) {
		this.message = options.message
	}
}

export type Press = {
	// The picture, its width and height, its first and last row, and where the blocks go.
	readonly astc: (...placesAndSizes: readonly number[]) => void
	// Where to put points, corners and strokes, each with how many, and where the packed body is.
	readonly body: (...placesAndCounts: readonly number[]) => void
	readonly drop: (mark: number) => void
	readonly get: (bytes: number) => number
	readonly half: (src: number, w: number, h: number, dst: number) => void
	readonly mark: () => number
	readonly memory: WebAssembly.Memory
	// One colour of a soft picture: where to, every so many bytes, its width and height, its step, and where from.
	readonly soft: (...placesAndSizes: readonly number[]) => void
}

function isPress(exports: WebAssembly.Exports): exports is Press & WebAssembly.Exports {
	return (
		Array.every(['astc', 'body', 'drop', 'get', 'half', 'mark', 'soft'], name => Predicate.isFunction(exports[name])) &&
		exports['memory'] instanceof WebAssembly.Memory
	)
}

export const openPress = Effect.fn('Press.openPress')(function* (bytes: ArrayBuffer) {
	return yield* pipe(
		Option.liftPredicate((yield* Effect.promise(() => WebAssembly.instantiate(bytes))).instance.exports, isPress),
		Effect.fromOption,
		Effect.mapError(() => new PressError({message: 'press.wasm is not the one this page was built with'}))
	)
})

export function putBytes(press: Press, bytes: Uint8Array) {
	const at = press.get(bytes.length + 64)
	new Uint8Array(press.memory.buffer, at, bytes.length).set(bytes)
	return at
}

// A picture as paint blocks, with its smaller copies; a size that is no multiple of four is filled up.
export function paintLevels(
	press: Press,
	picture: {
		readonly astc: boolean
		readonly at: number
		readonly h: number
		readonly levels: number
		readonly w: number
	}
) {
	const at = MutableRef.make(picture.at)
	return Array.makeBy(picture.levels, level => {
		const w = Math.floor(picture.w / 2 ** level)
		const h = Math.floor(picture.h / 2 ** level)
		const size = picture.astc ? Math.ceil(w / 4) * Math.ceil(h / 4) * 16 : w * h * 4
		const out = picture.astc ? press.get(size) : at.current
		if (picture.astc) press.astc(at.current, w, h, 0, h, out)
		const blocks = Uint8Array.from(new Uint8Array(press.memory.buffer, out, size))
		const half = press.get(w * h + 64)
		press.half(at.current, w, h, half)
		at.current = half
		return blocks
	})
}
