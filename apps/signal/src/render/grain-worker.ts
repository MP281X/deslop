import {Effect, MutableRef} from 'effect'

import {forRange} from '#rules/math.ts'
import {serve} from '#stretch/workers.ts'
import type {Work} from '#stretch/workers.ts'

export type GrainWork = Work<number, Uint8Array<ArrayBuffer>>

// Deterministic RGBA8 noise: the grain of paper and brush.
// oxlint-disable-next-line repository/no-import-side-effects -- A worker is an entry of its own: loading it starts it.
serve<GrainWork>((side, answer) =>
	Effect.sync(() => {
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
		answer(bytes, [bytes.buffer])
	})
)
