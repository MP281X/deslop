// What every enemy can do, on a body of its own.
import {Record} from 'effect'

import {smaller} from './math.ts'
import type {Motion, MoveOptions, Pose} from './motion.ts'
import {COMMON} from './motions.ts'

export function learnt(fit: Motion['fit'], common: typeof COMMON = COMMON) {
	return Record.map(common, move => ({...move, fit}) satisfies MoveOptions)
}

// A sword in the right hand, the left free of the grip.
export function single(out: Pose) {
	out.grip.put(smaller(out.grip.x - 0.16, -0.2), out.grip.y, out.grip.z)
	out.palm.put(0.42, smaller(out.grip.y - 0.05, -0.05), out.grip.z * 0.7)
}
