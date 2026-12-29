// The benchmark of Dev mode: it plays itself through every place of the map with everybody and everything there, the
// same steps each time, and tells what the pictures took in each place.
import {Array, Number, Option, Predicate} from 'effect'

import type {Doing} from './mates.ts'
import {PLACES} from './places.ts'
import type {DevPlace} from './places.ts'

import {HZ} from '#rules/wire.ts'

// Steps in each place.
const STAY = 6 * HZ

export type Result = {
	// Pictures a second that the screen can show.
	readonly goal: number
	// Milliseconds of the graphics chip for the middle picture, less than nothing where it does not tell.
	readonly graphics: number
	readonly metres: number
	// Milliseconds from one picture to the next.
	readonly middle: number
	readonly name: string
	readonly pictures: number
	// Milliseconds of the processor for the middle picture.
	readonly work: number
	readonly worst: number
}

type Row = {readonly gaps: number[]; readonly graphics: number[]; readonly works: number[]}

export type Stage = {
	readonly doing: Exclude<typeof Doing.Type, 'walk'>
	readonly ink: boolean
	readonly night: number
	readonly place: DevPlace
	readonly rain: number
}
export type Course = {
	readonly ends: (results: readonly Result[]) => void
	// Four of them, however many have fallen.
	readonly refill: () => void
	readonly stage: (stage: Stage) => void
}

// The value below which this share of them lies.
function shareOf(values: readonly number[], share: number) {
	return Number.round(Array.sort(values, Number.Order)[Math.floor(values.length * share)] ?? 0, 1)
}

export class Bench {
	private readonly course: Course
	private readonly rows: readonly Row[] = Array.makeBy(PLACES.length, () => ({gaps: [], graphics: [], works: []}))
	private last = Option.none<number>()
	private steps = 0

	constructor(course: Course) {
		this.course = course
	}

	private get nth() {
		return Math.floor(this.steps / STAY)
	}

	// From 0 to 1.
	get share() {
		return this.steps / (STAY * PLACES.length)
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
				night: this.nth / Number.decrement(PLACES.length),
				place,
				rain: (this.nth % 3) / 2
			})
		}
		if (this.steps % (HZ / 2) === 0) this.course.refill()
		this.steps += 1
	}

	// Each picture that was really drawn, once it is done.
	picture(at: number, cost: {readonly graphics: number; readonly work: number}) {
		const row = this.rows[this.nth]
		// Not until the land has come in and everybody stands.
		if (Predicate.isUndefined(row) || this.steps % STAY < 2 * HZ) {
			this.last = Option.none()
			return
		}
		Option.map(this.last, last => {
			row.gaps[row.gaps.length] = at - last
			row.graphics[row.graphics.length] = cost.graphics
			row.works[row.works.length] = cost.work
		})
		this.last = Option.some(at)
	}

	private finish() {
		const all = {
			gaps: Array.flatMap(this.rows, row => row.gaps),
			graphics: Array.flatMap(this.rows, row => row.graphics),
			works: Array.flatMap(this.rows, row => row.works)
		}
		// Its quickest pictures tell what the screen can do.
		const goal = shareOf(all.gaps, 0.1) < 11 ? 120 : 60
		this.course.ends(
			Array.map(
				[...Array.zip(PLACES, this.rows), [{metres: 0, name: 'ALL'}, all] as const],
				one =>
					({
						goal,
						graphics: shareOf(one[1].graphics, 0.5),
						metres: one[0].metres,
						middle: shareOf(one[1].gaps, 0.5),
						name: one[0].name,
						pictures: one[1].gaps.length,
						work: shareOf(one[1].works, 0.5),
						worst: shareOf(one[1].gaps, 0.99)
					}) satisfies Result
			)
		)
	}
}
