// The same chance every time, so that the town is always the same town.
export class Chance {
	private state: number

	constructor(seed: number) {
		this.state = seed * 7919 + 13
	}

	r(low = 0, high = 1) {
		this.state = (this.state * 48_271) % 2_147_483_647
		return low + (high - low) * (this.state / 2_147_483_647)
	}

	pick<T>(list: readonly [T, ...(readonly T[])]) {
		return list[Math.floor(this.r() * list.length)] ?? list[0]
	}
}
