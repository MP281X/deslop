// Throws that are the same on every device: a drawing begins with its number and is always the same drawing.
import {Number} from 'effect'

export class Dice {
	private state: number

	constructor(seed: number) {
		this.state = seed
	}

	next(low = 0, high = 1) {
		this.state = (this.state * 48_271) % 2_147_483_647
		return low + (high - low) * (this.state / 2_147_483_647)
	}

	// A whole number below `count`.
	pick(count: number) {
		return Math.floor(this.next() * count)
	}

	sign(share: number) {
		return this.next() < share ? -1 : 1
	}
}

export function xor(a: number, b: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- Bits of two whole numbers have no other way to be mixed; everything that throws dice from places mixes them here.
	return a ^ b
}

// Where a stroke must be laid again so that a page has no seam: itself, and once more over each edge it crosses.
export function acrossEdges(at: number, reach: number) {
	return [0, ...(at - reach < 0 ? [1] : []), ...(at + reach > 1 ? [-1] : [])]
}

export function fraction(value: number) {
	return Number.remainder(Number.increment(Number.remainder(value, 1)), 1)
}
