// Too tall for one: which giants hold their heart out of everybody's reach. The land has no ramp before them, so it says itself that you need somebody.
import {Number} from 'effect'

import {VariantId} from '#room/contract.ts'

// The way to play together that has them.
export const TALL = VariantId.make('tall')
// At least so many times its clay.
export const TALL_SIZE = 1.5
// Metres: what is left of the ramp.
export const TALL_RAMP = 5

export function isTall(n: number) {
	return Number.increment(n) % 4 === 0
}
