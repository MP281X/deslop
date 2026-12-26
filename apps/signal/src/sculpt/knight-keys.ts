// The moments of a move as rows of 51 numbers, laid over a performance and then corrected column by column. `#hero/row.ts` plays them.
import {Array, Number} from 'effect'

import {through} from './knight-lines.ts'
import type {Points} from './knight-lines.ts'
import {scaled} from './vectors.ts'

import {add} from '#hero/frames.ts'
import {FOOT, PART} from '#hero/row.ts'
import {forRange, lerp, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const LONG = 51
// A row holds steps of so much of a metre or a radian.
const FINE = 8000
// What changes sides in a mirror, and what only changes its sign.
const PAIRS = [
	[12, 21, 9],
	[30, 33, 3],
	[36, 39, 3]
] as const
const SIDEWAYS = [0, 3, 5, 6, 8, 9, 11, 12, 15, 18, 21, 24, 27, 30, 33, 36, 39, 42]
// Where a sword on the shoulder points, and how that changes with its weight and with the fist.
const SHOULDER = {fist: [0.22, 0.16, 0.08], from: [-0.31, 0.64, -0.91], weight: [-0.02, -0.31, -0.08]} as const
export const DEGREE = Math.PI / 180

export const FEET = [PART.feet, PART.feet + FOOT.long] as const
export const PELVIS = {lean: Number.increment(PART.pelvis), roll: PART.pelvis + 2, yaw: PART.pelvis} as const
export const CHEST = {lean: Number.increment(PART.chest), roll: PART.chest + 2, yaw: PART.chest} as const
export const HEAD = {lean: Number.increment(PART.head), roll: PART.head + 2, yaw: PART.head} as const

export type Change = (value: number, row: number) => number
export type Share = (row: number) => number
// A column, what it is multiplied with, what is added, and the column it is read from when that is another one.
export type Tune = readonly [part: number, times: number, ...rest: readonly number[]]

// Not shorter than a hair, so that nothing is divided by nothing.
export function unitOf(a: Vec3) {
	return scaled(a, 1 / Number.max(0.00001, Math.hypot(...a)))
}

export class Keys {
	readonly count: number
	// The moment of each row.
	readonly times: readonly number[]
	private readonly values: Float64Array

	constructor(times: readonly number[]) {
		this.times = times
		this.count = times.length
		this.values = new Float64Array(LONG * times.length)
	}

	read(row: number, part: number) {
		return this.values[row * LONG + part] ?? 0
	}

	put(row: number, part: number, value: number) {
		this.values[row * LONG + part] = value
	}

	vec(row: number, part: number) {
		return [this.read(row, part), this.read(row, Number.increment(part)), this.read(row, part + 2)] satisfies Vec3
	}

	time(row: number) {
		return this.times[row] ?? 0
	}

	column(part: number) {
		return Array.makeBy(this.count, row => this.read(row, part))
	}

	mean(part: number) {
		return Number.sumAll(this.column(part)) / this.count
	}

	private middle(part: number) {
		return [this.mean(part), this.mean(Number.increment(part)), this.mean(part + 2)] satisfies Vec3
	}

	edit(part: number, change: Change) {
		forRange(0, this.count, row => {
			this.put(row, part, change(this.read(row, part), row))
		})
	}

	lay(part: number, values: readonly number[]) {
		this.edit(part, (_value, row) => values[row] ?? 0)
	}

	tune(...tunes: readonly Tune[]) {
		for (const tune of tunes) {
			const [part, times, plus = 0, from = part] = tune
			this.edit(part, (_value, row) => this.read(row, from) * times + plus)
		}
	}

	// Moves three columns at once.
	place(part: number, to: (at: Vec3, row: number) => Vec3) {
		forRange(0, this.count, row => {
			this.values.set(to(this.vec(row, part), row), row * LONG + part)
		})
	}

	// As above, for the way of the blade.
	aim(to: (at: Vec3, row: number) => Vec3) {
		this.place(PART.blade, (at, row) => unitOf(to(at, row)))
	}

	// Goes over to a drawn line by a share of the way.
	pose(part: number, points: Points, share = 1) {
		const line = through(points)
		forRange(0, Number.decrement(points[0].length), index => {
			this.edit(part + index, (value, row) => lerp(value, line(this.time(row), index), share))
		})
	}

	// Adds a smooth line.
	sway(part: number, points: Points) {
		const line = through(points, {isSmooth: true})
		this.edit(part, (value, row) => value + line(this.time(row)))
	}

	// Fist and blade along a drawn line; a share of how the performer's hand trembled stays.
	fence(points: Points, share = 0.11) {
		const line = through(points)
		this.tremble(share, row => {
			const at = this.time(row)
			return [line(at), line(at, 1), line(at, 2)]
		})
		this.aim((_at, row) => {
			const at = this.time(row)
			return [line(at, 3), line(at, 4), line(at, 5)]
		})
		this.tune([PART.two, 0, 1])
	}

	// Puts the fist elsewhere and keeps a share of what it did around its middle.
	tremble(share: number, to: (row: number) => Vec3) {
		const middle = this.middle(PART.hand)
		this.place(PART.hand, (at, row) => add(to(row), add(at, middle, -1), share))
	}

	// The same for the way of the blade.
	waver(share: number, to: Vec3) {
		const middle = this.middle(PART.blade)
		this.aim(at => add(to, add(at, middle, -1), share))
	}

	// Lays the last row on the first, over so many rows at both ends.
	cycle(rows = 6) {
		const last = Number.decrement(this.count)
		forRange(0, LONG, part => {
			const half = (this.read(last, part) - this.read(0, part)) * 0.5
			forRange(0, rows, row => {
				this.put(row, part, this.read(row, part) + half * soft(1 - row / rows))
			})
			forRange(0, rows, row => {
				this.put(last - row, part, this.read(last - row, part) - half * soft(1 - row / rows))
			})
			this.put(last, part, this.read(0, part))
		})
	}

	// The sword lies on the shoulder, by so much of its weight.
	carry(weight: Share) {
		this.tune([PART.two, 0], [PART.carry, 0, 1], [PART.edge, 0, -0.5])
		this.aim((_at, row) => {
			const fist = this.vec(row, PART.hand)
			const rest = add(SHOULDER.from, SHOULDER.weight, weight(row))
			return add(rest, [fist[0] * SHOULDER.fist[0], fist[1] * SHOULDER.fist[1], fist[2] * SHOULDER.fist[2]])
		})
		this.edit(PART.hand, (_value, row) => 0.51 - 0.068 * weight(row) + 0.055 * this.read(row, PART.hand + 2))
		this.edit(Number.increment(PART.hand), (_value, row) => -0.01 + 0.05 * weight(row))
	}

	// Both feet stay where they are: aside, ahead and turned out by so many degrees, the right one first.
	stand(right: Vec3 = [-0.237, -0.26, -29], left: Vec3 = [0.216, 0.27, 12]) {
		Array.forEach([right, left], (foot, index) => {
			const at = FEET[index] ?? FEET[0]
			this.tune(
				[at, 0, foot[0]],
				[Number.increment(at), 0, 0.125],
				[at + 2, 0, foot[1]],
				[at + FOOT.yaw, 0, foot[2] * DEGREE],
				[at + FOOT.pitch, 0],
				[at + FOOT.stands, 0, 1]
			)
		})
	}

	// A foot along a drawn line: its place, its yaw and pitch in degrees, how much it stands.
	step(foot: number, points: Points) {
		this.pose(foot, points)
		this.tune([foot + FOOT.yaw, DEGREE], [foot + FOOT.pitch, DEGREE])
	}

	mirrored() {
		const other = new Keys(this.times)
		other.values.set(this.values)
		for (const pair of PAIRS) {
			const [one, two, long] = pair
			forRange(0, long, index => {
				other.edit(one + index, (_value, row) => this.read(row, two + index))
				other.edit(two + index, (_value, row) => this.read(row, one + index))
			})
		}
		for (const part of SIDEWAYS) other.tune([part, -1])
		return other
	}

	// Goes over to one row of another move by a share of the way.
	toward(other: Keys, share: number) {
		forRange(0, LONG, part => {
			this.edit(part, value => lerp(value, other.read(0, part), share))
		})
	}

	packed() {
		return Int16Array.from(this.values, value => Number.round(value * FINE, 0))
	}
}
