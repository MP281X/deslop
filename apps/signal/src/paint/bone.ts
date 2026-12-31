import {Number} from 'effect'

import {f32} from '#rules/math.ts'
import {roundPoint} from '#rules/vector.ts'
import type {Vec} from '#rules/vector.ts'

// Where a point of the unposed piece is in this picture.
export function bone(pieces: Float32Array, nth: number, local: Vec, out: Vec) {
	const x: number = local.x
	const y: number = local.y
	const z: number = local.z
	const m = nth * 12
	return roundPoint(
		out.put(
			f32(pieces, m) * x + f32(pieces, Number.increment(m)) * y + f32(pieces, m + 2) * z + f32(pieces, m + 3),
			f32(pieces, m + 4) * x + f32(pieces, m + 5) * y + f32(pieces, m + 6) * z + f32(pieces, m + 7),
			f32(pieces, m + 8) * x + f32(pieces, m + 9) * y + f32(pieces, m + 10) * z + f32(pieces, m + 11)
		)
	)
}
