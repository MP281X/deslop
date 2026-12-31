import {axis} from '#figure/knots.ts'
import {roundPoint} from '#rules/vector.ts'
import type {Vec} from '#rules/vector.ts'

// Where a point of the unposed piece is in this picture.
export function bone(pieces: Float32Array, nth: number, local: Vec, out: Vec) {
	const m = nth * 12
	return roundPoint(out.put(axis(pieces, m, local), axis(pieces, m + 4, local), axis(pieces, m + 8, local)))
}
