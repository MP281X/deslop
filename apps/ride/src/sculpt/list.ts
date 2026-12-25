import {antlersClay} from './antlers.ts'
import type {Sculpture} from './clay.ts'
import {mothClay} from './moth.ts'
import {rider} from './rider.ts'
import {scenery} from './scenery.ts'
import {serpentClay} from './serpent.ts'
import {stiltsClay} from './stilts.ts'
import {tortoiseClay} from './tortoise.ts'
import {totemClay} from './totem.ts'

// Each becomes a file in src/figures.
export const SCULPTURES: readonly Sculpture[] = [
	antlersClay,
	mothClay,
	rider,
	scenery,
	serpentClay,
	stiltsClay,
	tortoiseClay,
	totemClay
]
