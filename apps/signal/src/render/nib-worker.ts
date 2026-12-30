import {Array, Cause, Effect, Layer, Number, Stream, Struct, pipe} from 'effect'

import {makeNoiseTextureData} from './palette.ts'

import {forRange} from '#rules/math.ts'

export type Levels = readonly [Uint8Array<ArrayBuffer>, ...Uint8Array<ArrayBuffer>[]]

// The first MiB is the seamless 1024² nib plate: 460 groups of bowed,
// interrupted strokes. Keep pressure in R, separate from the paper teeth.
// Averaging the four raw channels avoids premultiplying by random alpha.
// Keep its temporary allocations local to the job.
function nib(parcel: ArrayBuffer) {
	if (parcel.byteLength === 0) return [makeNoiseTextureData(512)] as const
	const side = 1024
	const cells = side * side
	const plate = new Uint8Array(parcel, 0, cells)
	const pixels = makeNoiseTextureData(side)
	forRange(0, cells, i => {
		pixels[i * 4] = plate[i] ?? 0
	})
	const levels: [Uint8Array<ArrayBuffer>, ...Uint8Array<ArrayBuffer>[]] = [pixels]
	forRange(1, 11, mipLevel => {
		const width = side / 2 ** mipLevel
		const prev = levels[Number.decrement(mipLevel)] ?? pixels
		const next = new Uint8Array(width * width * 4)
		const stride = width * 8
		forRange(0, width * width * 4, i => {
			const at = Math.floor(i / (width * 4)) * stride + Math.floor(i / 4) * 8 + (i % 4)
			next[i] = Math.floor(
				0.5 + ((prev[at] ?? 0) + (prev[at + 4] ?? 0) + (prev[at + stride] ?? 0) + (prev[at + stride + 4] ?? 0)) * 0.25
			)
		})
		levels[mipLevel] = next
	})
	return levels
}
// oxlint-disable-next-line repository/no-import-side-effects -- Worker entry point.
pipe(
	Layer.effectDiscard(
		Stream.fromEventListener<MessageEvent<ArrayBuffer>>(self, 'message').pipe(
			Stream.runForEach(event =>
				Effect.sync(() => {
					const levels = nib(event.data)
					postMessage(levels, {transfer: Array.map(levels, Struct.get('buffer'))})
				})
			),
			// The page hears an error, and the opening begins anew.
			Effect.tapCause(cause => Effect.sync(() => reportError(Cause.squash(cause))))
		)
	),
	Layer.launch,
	Effect.runFork
)
