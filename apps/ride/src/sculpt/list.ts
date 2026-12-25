import {antlers} from './antlers.ts'
import type {Sculpture} from './clay.ts'
import {moth} from './moth.ts'
import {rider} from './rider.ts'
import {scenery} from './scenery.ts'
import {serpent} from './serpent.ts'
import {stilts} from './stilts.ts'
import {tortoise} from './tortoise.ts'
import {totem} from './totem.ts'

// Each becomes a file in src/figures.
export const SCULPTURES: readonly Sculpture[] = [antlers, moth, rider, scenery, serpent, stilts, tortoise, totem]
