// Throws that are the same on every device: a drawing begins with its number and is always the same drawing.
export class Dice {
	private state: number

	constructor(seed: number) {
		this.state = seed
	}

	next(low = 0, high = 1) {
		this.state = (this.state * 48_271) % 2_147_483_647
		return low + (high - low) * (this.state / 2_147_483_647)
	}
}

export function xor(a: number, b: number) {
	// oxlint-disable-next-line eslint/no-bitwise -- Bits of two whole numbers have no other way to be mixed; everything that throws dice from places mixes them here.
	return a ^ b
}
