import type {Weapon} from './weapon.ts'

import {band, pole, steel} from '#shape/carve.ts'

export const spear: Weapon = {
	dmg: 0.9,
	drawn: {
		build: pile => {
			pole(pile, -0.55, 0.96, 0.0165)
			band(pile, -0.54, 0.024)
			band(pile, 0.95, 0.03, 0.03)
			pile.poly(
				[
					[0, -0.02, 0.98],
					[0, 0.02, 0.98],
					[0, 0.078, 1.1],
					[0, 0, 1.42],
					[0, -0.078, 1.1],
					[0.015, 0, 1.08],
					[-0.015, 0, 1.08]
				],
				[
					[0, 1, 5],
					[1, 2, 5],
					[2, 3, 5],
					[3, 4, 5],
					[4, 0, 5],
					[0, 6, 1],
					[1, 6, 2],
					[2, 6, 3],
					[3, 6, 4],
					[4, 6, 0]
				],
				steel
			)
		},
		ends: [1.42, 0.55]
	},
	id: 'spear',
	jump: 8.4,
	long: 2.1,
	name: 'Spear',
	parry: 0.13,
	pull: false,
	vault: true,
	wide: false
}
