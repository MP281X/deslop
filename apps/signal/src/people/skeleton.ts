// The bones a figure is drawn with: per bone the three rows of its frame, as the shader reads them.
import {Number, Tuple} from 'effect'

import type {Frame} from './vectors.ts'

const AXES = [0, 1, 2] as const
export const PELVIS = 0
export const BACK = 1
export const HEAD = 2
export const TOOL = 3
export const HEM = 4
export const KNOT = 5
export const CART = 18
// The reaper's own: the hand round the haft and the haft, his two open hands, the heaps he breaks into and the band under his chin.
export const FIST = 11
export const GRIP = 18
export const OPEN_HANDS = [17, 23] as const
export const CHIPS = 20
export const COLLAR = 24
export const AXLES = [19, 20] as const
// Numbers per bone, and per figure of 26 bones.
export const BONE = 12
export const ROW = 26 * BONE
// Left, then right. A limb's bones follow each other: thigh, shin and foot, upper arm, forearm and hand. The fingers are the open hand of somebody who runs, the tail hangs from the apron.
export const HALVES: readonly [Half, Half] = [
	{fingers: 21, limbs: 6, side: 1, tail: 23},
	{fingers: 22, limbs: 12, side: -1, tail: 24}
]

export type Half = {readonly fingers: number; readonly limbs: number; readonly side: number; readonly tail: number}

export class Skeleton {
	readonly rows = new Float64Array(ROW)

	put(bone: number, frame: Frame) {
		for (const axis of AXES) {
			const at = bone * BONE + axis * 4
			this.rows[at] = frame.x[axis]
			this.rows[Number.increment(at)] = frame.y[axis]
			this.rows[at + 2] = frame.z[axis]
			this.rows[at + 3] = frame.p[axis]
		}
	}

	get(bone: number) {
		const read = (column: number) => {
			const at = bone * BONE + column
			return Tuple.make(this.rows[at] ?? 0, this.rows[at + 4] ?? 0, this.rows[at + 8] ?? 0)
		}
		return {p: read(3), x: read(0), y: read(1), z: read(2)} satisfies Frame
	}

	// Makes a bone wider, longer or deeper around its own joint.
	stretch(bone: number, x: number, y: number, z: number) {
		for (const axis of AXES) {
			const at = bone * BONE + axis * 4
			this.rows[at] = (this.rows[at] ?? 0) * x
			this.rows[Number.increment(at)] = (this.rows[Number.increment(at)] ?? 0) * y
			this.rows[at + 2] = (this.rows[at + 2] ?? 0) * z
		}
	}
}
