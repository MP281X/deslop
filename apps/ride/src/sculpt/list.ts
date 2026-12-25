import {antlers} from './antlers.ts'
import type {Sculpture} from './clay.ts'
import {rider} from './rider.ts'
import {scenery} from './scenery.ts'

// Each becomes a file in src/figures.
export const SCULPTURES: readonly Sculpture[] = [antlers, rider, scenery]
