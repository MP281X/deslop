// The benchmark of Dev mode: it plays itself through every place of the map with everybody and everything there, the
// same steps each time, and tells what the pictures took in each place.
import {Array, Number, Option, Predicate} from 'effect'

import type {Doing} from './mates.ts'
import {PLACES} from './places.ts'

import {larger} from '#rules/math.ts'
import {HZ} from '#rules/wire.ts'

// Steps in each place.
const STAY = 6 * HZ

export type Result = {
	readonly metres: number
	// Milliseconds from one picture to the next.
	readonly middle: number
	readonly name: string
	readonly pictures: number
	readonly rate: number
	readonly worst: number
}

export type Stage = {
	readonly doing: Exclude<typeof Doing.Type, 'walk'>
	readonly ink: boolean
	readonly metres: number
	readonly night: number
	readonly rain: number
}
export type Course = {
	readonly ends: (results: readonly Result[]) => void
	// Four of them, however many have fallen.
	readonly refill: () => void
	readonly stage: (stage: Stage) => void
}

function resultOf(name: string, metres: number, gaps: readonly number[]) {
	const sorted = Array.sort(gaps, Number.Order)
	const middle = sorted[Math.floor(sorted.length / 2)] ?? 0
	return {
		metres,
		middle: Number.round(middle, 1),
		name,
		pictures: sorted.length,
		rate: Number.round((1000 * sorted.length) / larger(1, Number.sumAll(sorted)), 0),
		worst: Number.round(sorted[Math.floor(sorted.length * 0.99)] ?? middle, 1)
	} satisfies Result
}

export class Bench {
	private readonly course: Course
	private readonly gaps = Array.makeBy(PLACES.length, () => Array.empty<number>())
	private last = Option.none<number>()
	private steps = 0

	constructor(course: Course) {
		this.course = course
	}

	private get nth() {
		return Math.floor(this.steps / STAY)
	}

	// Off the road, to and fro: the same view each time, whoever holds the phone.
	get sway() {
		return Math.sin((this.steps / HZ) * 0.9) * 0.7
	}

	// Before each step of the world.
	step() {
		const place = PLACES[this.nth]
		if (Predicate.isUndefined(place)) {
			this.finish()
			return
		}
		if (this.steps % STAY === 0) {
			this.course.stage({
				doing: this.nth % 3 === 2 ? 'hook' : 'fight',
				// Now and then, so that dry, wet and ink each meet day and night.
				ink: this.nth % 4 === 3,
				metres: place.metres,
				night: this.nth / Number.decrement(PLACES.length),
				rain: (this.nth % 3) / 2
			})
		}
		if (this.steps % (HZ / 2) === 0) this.course.refill()
		this.steps += 1
	}

	// Each picture that was really drawn.
	picture(at: number) {
		const row = this.gaps[this.nth]
		// Not until the land has come in and everybody stands.
		if (Predicate.isUndefined(row) || this.steps % STAY < 2 * HZ) {
			this.last = Option.none()
			return
		}
		Option.map(this.last, last => {
			row[row.length] = at - last
		})
		this.last = Option.some(at)
	}

	private finish() {
		this.course.ends([
			...Array.map(PLACES, (place, nth) => resultOf(place.name, place.metres, this.gaps[nth] ?? [])),
			resultOf('ALL', 0, Array.flatten(this.gaps))
		])
	}
}
