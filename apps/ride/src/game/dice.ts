// Chance that can be rolled again: the same seed throws the same dice, so two pictures of one moment match.
export class Dice {
	private state: number

	public constructor(seed: number) {
		this.state = seed
	}

	public next() {
		this.state = (this.state * 16_807) % 2_147_483_647
		return this.state / 2_147_483_647
	}

	public between(low: number, high: number) {
		return low + (high - low) * this.next()
	}
}
