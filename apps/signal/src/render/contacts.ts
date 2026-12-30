import {Array, Number} from 'effect'

import {f32, forRange, smaller, u32} from '#rules/math.ts'
import {ACTORS} from '#rules/wire.ts'

// A 32 m repeat covers the near fight. Wrapping can only add candidates,
// never drop one. Each two-metre tile has a bit per sole, then eight heels.
const SIDE = 16
const SOLES = ACTORS * 2
export const MASK_WORDS = SIDE * SIDE * 4

const EMPTY = new Uint32Array(MASK_WORDS)

function mark(masks: Uint32Array, index: number, x: number, z: number, r: number) {
	const word = Math.floor(index / 32)
	const bit = 2 ** (index % 32)
	const left = Math.floor((x - r) / 2)
	const top = Math.floor((z - r) / 2)
	const right = smaller(left + SIDE, Number.increment(Math.floor((x + r) / 2)))
	const bottom = smaller(top + SIDE, Number.increment(Math.floor((z + r) / 2)))
	forRange(top, bottom, row => {
		const start = (((row % SIDE) + SIDE) % SIDE) * SIDE
		forRange(left, right, col => {
			const at = (start + (((col % SIDE) + SIDE) % SIDE)) * 4 + word
			const tiles = masks
			tiles[at] = u32(masks, at) + bit
		})
	})
}

export function indexContacts(
	masks: Uint32Array,
	feet: Float32Array,
	count: number,
	heels: readonly Float32Array[],
	time: number
) {
	masks.set(EMPTY)
	forRange(0, count, j => {
		const i = j * 4
		// sqrt(.051) times the boot scale, rounded outward.
		mark(masks, j, f32(feet, i), f32(feet, i + 2), 0.227 * Math.abs(f32(feet, i + 3)) + 0.001)
	})
	Array.forEach(heels, (heel, j) => {
		const birth = f32(heel, 3)
		const age = Math.fround(Math.fround(time) - birth)
		if (age > 2 || (birth <= 0 && f32(heel, 7) === 0)) return
		// Include the broken outer crest of both river and pool, wave offset,
		// pencil fringe and wet tread. Velocity and facing are unit directions.
		const radius = age < 1.31 ? 0.45 + Math.abs(age) * (1.25 + 0.35 * Math.abs(f32(heel, 6))) : 0.3
		mark(masks, SOLES + j, f32(heel, 0), f32(heel, 1), radius)
	})
}
