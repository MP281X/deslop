// Reuse the compiled tracks. Only the body sampling one changes its own pose.
import {Record} from 'effect'

import {smaller} from './math.ts'
import type {Motion, Pose} from './motion.ts'
import {COMMON} from './motions.ts'

export function learnt(fit: Motion['fit'], moves = COMMON) {
	return Record.map(moves, move => ({...move, fit}))
}

// A sword in the right hand, the left free of the grip.
export function single(out: Pose) {
	out.grip.put(smaller(out.grip.x - 0.16, -0.2), out.grip.y, out.grip.z)
	out.palm.put(0.42, smaller(out.grip.y - 0.05, -0.05), out.grip.z * 0.7)
}
