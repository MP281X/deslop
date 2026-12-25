import {Array, Tuple} from 'effect'

import type {Weapon} from './weapon.ts'

import {DUSK, OWN, concrete, leather, pole, ring, slab} from '#shape/carve.ts'

// Eight corners round the arm that carries it.
function disc(x: number, r: number) {
	return Array.map(ring(0, r, r, 8, Math.PI / 8), p => Tuple.make(x, p[0], p[1]))
}

export const shield: Weapon = {
	dmg: 0.7,
	drawn: {
		build: pile => {
			pole(pile, -0.12, 0.12, 0.017)
			pile.loft([disc(-0.09, 0.33), disc(-0.112, 0.36), disc(-0.15, 0.34)], concrete, {soft: 0.7})
			pile.loft([disc(-0.149, 0.15), disc(-0.185, 0.1)], leather, {tint: OWN})
			for (const z of [-0.12, 0.12]) slab(pile, [-0.045, 0, z], [0.1, 0.034, 0.03], 0.008, {pen: 0.7, tint: DUSK})
		},
		ends: [0.36, 0.36]
	},
	id: 'shield',
	jump: 8,
	long: 0.8,
	name: 'Shield',
	parry: 0.34,
	pull: false,
	vault: false,
	wide: true
}
