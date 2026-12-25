import {Number} from 'effect'

// Numbers for the graphics chip, written four at a time and in place: nothing is left to clean up.
export class Fours {
	readonly list: Float32Array

	constructor(count: number) {
		this.list = new Float32Array(count * 4)
	}

	put(at: number, a: number, b: number, c: number, d: number) {
		this.list[at] = a
		this.list[Number.increment(at)] = b
		this.list[at + 2] = c
		this.list[at + 3] = d
	}
}
