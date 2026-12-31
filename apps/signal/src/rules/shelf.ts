import {Array, Iterable, MutableHashMap, Option, pipe} from 'effect'

import type {Flat} from './math.ts'
import {fieldKey} from './survey.ts'

// What was found out about the squares of the country, the latest so many of them: friends far apart never take each
// other's room. Whoever comes back to one that was lost only waits for another survey.
export class Shelf<Found> {
	private readonly kept = MutableHashMap.empty<number, Found>()
	private last = Option.none<{readonly found: Found; readonly key: number}>()
	private readonly survey: (i: number, j: number) => Found
	private readonly size: number
	constructor(survey: (i: number, j: number) => Found, size = 2048) {
		this.survey = survey
		this.size = size
	}
	has(i: number, j: number) {
		return MutableHashMap.has(this.kept, fieldKey(i, j))
	}
	// Most ask again for the square they asked for last.
	of(i: number, j: number) {
		const key = fieldKey(i, j)
		const last = Option.getOrUndefined(this.last)
		if (last?.key === key) return last.found
		const found = this.kept.pipe(
			MutableHashMap.get(key),
			Option.getOrElse(() => this.add(key, this.survey(i, j)))
		)
		this.last = Option.some({found, key})
		return found
	}
	// For what somebody worked out a piece at a time.
	put(i: number, j: number, found: Found) {
		if (!this.has(i, j)) this.add(fieldKey(i, j), found)
	}
	private add(key: number, found: Found) {
		if (MutableHashMap.size(this.kept) >= this.size) {
			pipe(
				MutableHashMap.keys(this.kept),
				Iterable.head,
				Option.map(oldest => MutableHashMap.remove(this.kept, oldest))
			)
		}
		MutableHashMap.set(this.kept, key, found)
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
