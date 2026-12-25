import {Array, Number, Tuple} from 'effect'

import type {Weapon} from './weapon.ts'

import type {Vec3} from '#rules/math.ts'
import {DUSK, band, pole, steel} from '#shape/carve.ts'

// Along the bend, from the shaft to the point: across, ahead, how thick.
function bent(i: number) {
	const u = i / 7
	const g = -0.55 + u * 3.7
	return Tuple.make(Math.sin(g) * 0.155, 0.45 - Math.cos(g) * 0.165, 0.034 * (1 - u * 0.88))
}

export const hook: Weapon = {
	dmg: 0.8,
	drawn: {
		build: pile => {
			pole(pile, -0.14, 0.18, 0.0185)
			band(pile, 0.19, 0.03, 0.026)
			band(pile, -0.15, 0.028, 0.014, DUSK)
			const foot: readonly Vec3[] = [
				[0, -0.09, 0.2],
				[0.018, -0.05, 0.2],
				[0, -0.02, 0.2],
				[-0.018, -0.05, 0.2]
			]
			const rings = Array.makeBy(8, i => {
				const at = bent(i)
				const a = bent(Number.max(0, Number.decrement(i)))
				const b = bent(Number.min(7, Number.increment(i)))
				const l = Math.hypot(b[0] - a[0], b[1] - a[1])
				const y = (-(b[1] - a[1]) / l) * at[2]
				const z = ((b[0] - a[0]) / l) * at[2]
				return [
					[0, at[0] + y, at[1] + z],
					[0.016, at[0], at[1]],
					[0, at[0] - y, at[1] - z],
					[-0.016, at[0], at[1]]
				] satisfies readonly Vec3[]
			})
			pile.loft([foot, ...rings], steel, {soft: 0.9})
		},
		ends: [0.62, 0.16]
	},
	id: 'hook',
	jump: 9.2,
	long: 0.95,
	name: 'Hook',
	parry: 0.15,
	pull: true,
	vault: false,
	wide: false
}
