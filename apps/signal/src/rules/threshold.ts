// The last flat span before the gate. Cell numbers run across, then back towards the stairs.
// A first strike splits a slab. The second leaves a short fuse and drops it into the pour.
import {Array, Function, Number} from 'effect'

import {clamp} from './math.ts'
import {HZ} from './timings.ts'

export const GATE = {x: 22.42, y: 1.04, z: -61}
export const SPAN = {columns: 3, deep: 1.7, rows: 4, wide: 1.84}
export const FUSE = 54
export const RETURN = 7 * HZ
export const WHOLE = Array.makeBy(SPAN.columns * SPAN.rows, Function.constant(0))

export function slabAt(x: number, z: number) {
	const across = Math.floor((x - GATE.x) / SPAN.wide + SPAN.columns / 2)
	const back = Math.floor((z - GATE.z) / SPAN.deep + SPAN.rows / 2)
	if (across < 0 || across >= SPAN.columns || back < 0 || back >= SPAN.rows) return -1
	return across + back * SPAN.columns
}

export function isHole(floor: readonly number[], x: number, z: number) {
	return (floor[slabAt(x, z)] ?? 0) > FUSE
}

export function cooling(floor: readonly number[]) {
	if (!Array.some(floor, age => age > 0)) return floor
	return Array.map(floor, age => {
		if (age >= RETURN) return 0
		return age > 0 ? Number.increment(age) : age
	})
}

export function cracked(floor: readonly number[], target: {readonly x: number; readonly z: number}): readonly number[] {
	const at = slabAt(clamp(target.x, GATE.x - 2.6, GATE.x + 2.6), clamp(target.z, GATE.z - 3.3, GATE.z + 3.3))
	// The two keystones under his heels hold the bridge up.
	const side = target.x < GATE.x ? -1 : 1
	const hit = at === 4 || at === 7 ? at + side : at
	return Array.map(floor, (age, index) => {
		if (index !== hit || age > 0) return age
		return age === 0 ? -1 : 1
	})
}
