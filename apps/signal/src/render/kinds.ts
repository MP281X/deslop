// What a stamp is, by name on the page and in the shaders. After `ring` comes what is built and, from `buttress`, what
// is cut from a cliff: a new part of either kit takes the next number. `cove` is the authored shore, one stamp of its own.
import {numbers} from './words.ts'

export const KIND = {
	abbey: 10,
	altar: 13,
	arcade: 12,
	arch: 1,
	birch: 6,
	block: 2,
	buttress: 17,
	cantilever: 19,
	chalet: 9,
	cove: 21,
	lantern: 15,
	oak: 3,
	orchard: 5,
	pier: 11,
	pine: 4,
	ring: 7,
	stele: 14,
	strata: 18,
	talus: 20,
	tower: 8,
	vigil: 16
} as const
export const KIND_WGSL = numbers(KIND)
