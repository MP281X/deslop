import {Array} from 'effect'

import type {Flat} from './math.ts'

// What was found out about the squares of the country, each until another needs its room. Whoever comes back to one that
// was lost only waits for another survey, never gets somebody else's.
export class Shelf<Found> {
	private readonly kept = Array.allocate<{readonly found: Found; readonly i: number; readonly j: number}>(4096)
	private readonly survey: (i: number, j: number) => Found
	private readonly size: number
	constructor(survey: (i: number, j: number) => Found, size = 2048) {
		this.survey = survey
		this.size = size
	}
	private slot(i: number, j: number) {
		return ((Math.imul(i, 37) + j) % this.size) + this.size
	}
	has(i: number, j: number) {
		const known = this.kept[this.slot(i, j)]
		return known?.i === i && known.j === j
	}
	of(i: number, j: number) {
		const slot = this.slot(i, j)
		const known = this.kept[slot]
		if (known?.i === i && known.j === j) return known.found
		const found = this.survey(i, j)
		this.kept[slot] = {found, i, j}
		return found
	}
}

// Every square of that size within `r` of a place.
export function squares(at: Flat, r: number, size: number) {
	return Array.cartesian(
		Array.range(Math.floor((at.x - r) / size), Math.floor((at.x + r) / size)),
		Array.range(Math.floor((at.z - r) / size), Math.floor((at.z + r) / size))
	)
}
