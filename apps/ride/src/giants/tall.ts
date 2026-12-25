// Too tall for one: which giants hold their heart out of everybody's reach. The land has no ramp before them, so it says itself that you need somebody.
import {VariantId} from '#room/contract.ts'

// The second one shows what a friend is for, and then every fourth.
const EVERY = 4
// The way to play together that has them.
export const TALL = VariantId.make('tall')
// At least so many times its clay.
export const TALL_SIZE = 1.5
// Metres: what is left of the ramp.
export const TALL_RAMP = 5

export function isTall(n: number) {
	return n % EVERY === 1
}

// How many of them stand before the nth.
export function tallsBefore(n: number) {
	return Math.floor((n + EVERY - 2) / EVERY)
}
