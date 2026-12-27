import {Array, Number} from 'effect'

import type {Foe} from './foe.ts'
import {clamp} from './math.ts'
import {DT} from './timings.ts'

export function flood(foe: Foe) {
	const t = foe.ink * DT
	const ebb = foe.action === 'fallen' ? clamp((foe.age * DT) / 2.05) : 0
	return -4 + 16.2 * clamp(t / 2) + 31 * clamp((t - 2) / 2.05) - 48 * ebb
}

export function submerged(foe: Foe, x: number, z: number) {
	if (Math.hypot(x - 9, (z + 39) * 0.52) - 0.36 * (x - 9) > flood(foe)) return false
	return !Array.some(foe.scars, cut => {
		const t = (foe.ink - cut[3]) * DT
		if (t > 2.6) return false
		const u = x - cut[0]
		const v = z - cut[1]
		const r = Math.hypot(u, v)
		const front = Math.sin(cut[2]) * u + Math.cos(cut[2]) * v
		const arm = Math.cos(cut[2]) * u - Math.sin(cut[2]) * v
		const sweep = clamp(t * 6)
		return (
			arm + Number.decrement(2 * sweep) * 5 > 0 &&
			front > -0.27 * r + 0.085 * arm * arm &&
			Math.abs(r - 1.9) < 1.43 * sweep * clamp((2.6 - t) / 1.4)
		)
	})
}
