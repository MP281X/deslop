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

export function unsigned(value: number) {
	return value < 0 ? value + 4_294_967_296 : value
}

// A whole number with its high bits laid over its low ones.
function fold(value: number, by: number) {
	return xor(value, Math.floor(unsigned(value) / 2 ** by))
}

// Two whole numbers make a throw from 0 to 1.
export function hashOf(a: number, b: number) {
	const mixed = Math.imul(fold(xor(Math.imul(a, 374_761_393), Math.imul(b, 668_265_263)), 13), 1_274_126_177)
	return unsigned(fold(Math.imul(fold(mixed, 16), 2_246_822_519), 15)) / 4_294_967_296
}

// Where a stroke must be laid again so that a page has no seam: itself, and once more over each edge it crosses.
export function acrossEdges(at: number, reach: number) {
	return [0, ...(at - reach < 0 ? [1] : []), ...(at + reach > 1 ? [-1] : [])]
}

export function fraction(value: number) {
	return Number.remainder(Number.increment(Number.remainder(value, 1)), 1)
}

// Two whole numbers make three throws from 0 to 1, a thousand steps each: the shader's own.
export function threeOf(a: number, b: number): readonly [number, number, number] {
	const sum = Math.imul(Math.imul(a, 0x9e_37_79_b1) + Math.imul(b, 0x85_eb_ca_77) + 0xc2_b2_ae_3d, 1)
	const bits = unsigned(fold(Math.imul(fold(Math.imul(fold(sum, 16), 0x7f_eb_35_2d), 15), 0x84_6c_a6_8b), 16))
	return [(bits % 1024) / 1023, (Math.floor(bits / 1024) % 1024) / 1023, (Math.floor(bits / 1_048_576) % 1024) / 1023]
}

// One whole number makes a throw from 0 to 1.
export function throwOf(value: number) {
	return (
		unsigned(fold(Math.imul(fold(Math.imul(fold(value, 15), 0x2c_1b_3c_6d), 12), 0x29_7a_2d_39), 15)) / 4_294_967_296
	)
}

// A common throw for every friend's weather, independent of how often it is drawn.
export function weatherDice(...values: readonly number[]) {
	const state = {word: 0x9e_37_79_b9}
	for (const value of values) {
		const first = Math.imul(xor(state.word, value), 0x85_eb_ca_6b)
		state.word = fold(Math.imul(fold(first, 13), 0xc2_b2_ae_35), 16)
	}
	return unsigned(state.word) / 4_294_967_296
}
