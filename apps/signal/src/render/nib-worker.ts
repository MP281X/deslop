import {Array, Effect, MutableRef, Number, Struct} from 'effect'

import {forRange} from '#rules/math.ts'
import {serve} from '#stretch/workers.ts'
import type {Work} from '#stretch/workers.ts'

// Deterministic RGBA8 noise.
function makeNoiseTextureData(side: number) {
	const bytes = new Uint8Array(side * side * 4)
	const state = MutableRef.make(7)
	forRange(0, bytes.length, index => {
		const next = Math.trunc(state.current + 0x6d_2b_79_f5)
		state.current = next
		// oxlint-disable-next-line eslint/no-bitwise -- Exact Mulberry32 mix.
		const t0 = Math.imul(next ^ (next >>> 15), 1 | next)
		// oxlint-disable-next-line eslint/no-bitwise -- Exact Mulberry32 mix.
		const t1 = (t0 + Math.imul(t0 ^ (t0 >>> 7), 61 | t0)) ^ t0
		// oxlint-disable-next-line eslint/no-bitwise -- Unsigned byte output.
		bytes[index] = ((t1 ^ (t1 >>> 14)) >>> 0) % 256
	})
	return bytes
}

export type Levels = readonly [Uint8Array<ArrayBuffer>, ...Uint8Array<ArrayBuffer>[]]
// A plate, or nothing for the plain grain.
export type NibWork = Work<ArrayBuffer, Levels>

// The first MiB is the seamless 1024² nib plate: 460 groups of bowed,
// interrupted strokes. Keep pressure in R, separate from the paper teeth.
// The impression reads pressure and the original alpha only, at LOD 0–6.
// Keep its temporary allocations local to the job.
function nib(parcel: ArrayBuffer) {
	if (parcel.byteLength === 0) return [makeNoiseTextureData(512)] as const
	const side = 1024
	const cells = side * side
	const plate = new Uint8Array(parcel, 0, cells)
	const noise = makeNoiseTextureData(side)
	const pixels = new Uint8Array(cells * 2)
	forRange(0, cells, i => {
		pixels[i * 2] = plate[i] ?? 0
		pixels[Number.increment(i * 2)] = noise[i * 4 + 3] ?? 0
	})
	const levels: [Uint8Array<ArrayBuffer>, ...Uint8Array<ArrayBuffer>[]] = [pixels]
	forRange(1, 7, mipLevel => {
		const width = side / 2 ** mipLevel
		const prev = levels[Number.decrement(mipLevel)] ?? pixels
		const next = new Uint8Array(width * width * 2)
		const stride = width * 4
		forRange(0, width * width * 2, i => {
			const at = Math.floor(i / (width * 2)) * stride + Math.floor(i / 2) * 4 + (i % 2)
			next[i] = Math.floor(
				0.5 + ((prev[at] ?? 0) + (prev[at + 2] ?? 0) + (prev[at + stride] ?? 0) + (prev[at + stride + 2] ?? 0)) * 0.25
			)
		})
		levels[mipLevel] = next
	})
	return levels
}
// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<NibWork>((parcel, answer) =>
	Effect.sync(() => {
		const levels = nib(parcel)
		answer(levels, Array.map(levels, Struct.get('buffer')))
	})
)
