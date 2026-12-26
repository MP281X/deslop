import type {Weapon} from './weapon.ts'

import {DUSK, band, pole, slab, steel} from '#shape/carve.ts'

const LONG = 1.26
const WIDE = 0.054

export const blade: Weapon = {
	dmg: 1.25,
	drawn: {
		build: pile => {
			pole(pile, -0.19, 0.11, 0.0165)
			band(pile, -0.205, 0.024, 0.02)
			slab(pile, [0, 0.004, 0.118], [0.04, 0.176, 0.034], 0.01, {pen: 0.9, tint: DUSK})
			pile.poly(
				[
					[0, -WIDE, 0.13],
					[0, WIDE, 0.13],
					[0, WIDE * 1.1, LONG - 0.3],
					[0, WIDE * 0.3, LONG - 0.12],
					[0, -WIDE * 0.95, LONG],
					[0.013, 0.014, 0.13],
					[-0.013, 0.014, 0.13],
					[0.013, 0.01, LONG - 0.26],
					[-0.013, 0.01, LONG - 0.26]
				],
				[
					[0, 5, 7, 4],
					[1, 2, 7, 5],
					[2, 3, 7],
					[3, 4, 7],
					[0, 4, 8, 6],
					[1, 6, 8, 2],
					[2, 8, 3],
					[3, 8, 4],
					[0, 6, 5],
					[1, 5, 6]
				],
				steel
			)
		},
		ends: [1.26, 0.23]
	},
	id: 'blade',
	jump: 8.4,
	long: 1.3,
	name: 'Great blade',
	parry: 0.17,
	pull: false,
	vault: false,
	wide: false
}
