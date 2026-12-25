import {Function} from 'effect'

import type {Weapon} from './weapon.ts'

export const bare: Weapon = {
	dmg: 0.55,
	// Nothing in his hand, so nothing to draw.
	drawn: {build: Function.constVoid, ends: [0, 0]},
	id: 'bare',
	jump: 8.4,
	long: 0.5,
	name: 'Bare hands',
	parry: 0.12,
	pull: false,
	vault: false,
	wide: false
}
