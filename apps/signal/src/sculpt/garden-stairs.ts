// The stairs up from the first terrace: two short flights and a longer one, with the breach beside them.
import {Array, Number, Tuple, pipe} from 'effect'

import {CREAM, KIND, hex, panel} from './garden-bed.ts'
import type {Bed} from './garden-bed.ts'
import {scaled} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {between, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How many steps, how deep and high each, from which middle and width to which, and how long the landing after them.
const FLIGHTS = [
	{count: 5, from: [0.12, 4.35], land: 0.81, rise: 0.172, run: 0.426, to: [0.27, 4.82]},
	{count: 5, from: [0.27, 4.82], land: 0.867, rise: 0.169, run: 0.429, to: [1.71, 4.27]},
	{count: 6, from: [1.71, 4.27], land: 0, rise: 0.18, run: 0.402, to: [3.54, 5.08]}
] as const
const WORN = hex(0xff_eb_bc)
const BRIGHT = hex(0xff_e6_c6)

type Edge = {readonly at: Vec3; readonly run: number}
type Tread = {
	readonly far: number
	readonly isLanding: boolean
	readonly rise: number
	readonly row: number
	readonly run: number
	readonly wide: number
	readonly x: number
	readonly y: number
}

// The far side of the breach, above a point of its rim.
function outer(point: Vec3) {
	return add(add(point, UP, 0.069), [0.51, 0, 0])
}

export class Stairs {
	// How far back they end, and how high.
	exit = 4.44
	top = 0
	private readonly bed: Bed
	private left: readonly Edge[] = []
	private right: readonly Edge[] = []

	constructor(bed: Bed) {
		this.bed = bed
	}

	build() {
		this.bed.guard(-2.87, -this.exit, 1.79, 0.23)
		this.bed.guard(2.94, -this.exit, 1.47, 0.26)
		for (const flight of FLIGHTS) {
			forRange(0, flight.land > 0 ? Number.increment(flight.count) : flight.count, row => {
				const isLanding = row === flight.count
				const run = isLanding ? flight.land : flight.run + (this.bed.dice.roll() - 0.5) * 0.071
				const rise = isLanding ? 0 : flight.rise + 0.019 * (this.bed.dice.roll() - 0.5)
				const share = row / flight.count
				this.top += rise
				this.step({
					far: this.exit,
					isLanding,
					rise,
					row,
					run,
					wide: flight.from[1] + (flight.to[1] - flight.from[1]) * share,
					x: flight.from[0] + (flight.to[0] - flight.from[0]) * share,
					y: this.top
				})
				this.exit += run
			})
		}
		this.breach()
	}

	private step(tread: Tread) {
		const left = tread.x - tread.wide * 0.5
		const right = tread.x + tread.wide * 0.5
		this.bed.slab([tread.x, tread.y, -tread.far - tread.run / 2, tread.wide, tread.run + 0.004, 1.62, 0, 0, 'steps'])
		this.bed.guard(left - 0.21, -tread.far - tread.run / 2, 0.397, tread.run + 0.006)
		this.bed.guard(right + 0.21, -tread.far - tread.run / 2, 0.397, tread.run + 0.006)
		const turn = this.bed.dice.roll() * 0.38 - 0.19
		const pigment = scaled(CREAM, 0.92 + 0.09 * this.bed.dice.roll())
		const chips = [0, 0.234 + turn * 0.35, 0.49 + turn * 0.44, 0.76 + turn * 0.37, 1]
		for (const pair of Array.zip(chips, Array.drop(chips, 1))) {
			const from = left + (tread.wide + 0.22) * pair[0] - 0.11
			const to = left + (tread.wide + 0.22) * pair[1] - 0.11
			this.slip(tread, [from, tread.y, -tread.far], [to, tread.y, -tread.far], pigment)
		}
		this.left = [...this.left, {at: [left, tread.y, -tread.far], run: tread.run}]
		this.right = [...this.right, {at: [right, tread.y, -tread.far], run: tread.run}]
	}

	// One worn stone of a step, with a chip out of its front.
	private slip(tread: Tread, from: Vec3, to: Vec3, pigment: Vec3) {
		const deep = 0.009 + this.bed.dice.roll() * 0.046
		const chip = [
			(from[0] + to[0]) / 2 + 0.076,
			tread.y - this.bed.dice.roll() * 0.041,
			-tread.far + deep
		] satisfies Vec3
		const v = (tread.row % 3) / 3
		const start = this.bed.dice.roll() * 0.28
		Array.forEach(
			[
				[from, chip],
				[chip, to]
			] as const,
			(edge, index) => {
				const u = start + 0.26 * index
				const right = start + 0.26 * Number.increment(index)
				const low = tread.y - tread.rise - 0.065
				this.bed.face([edge[0], edge[1], [edge[1][0], low, -tread.far], [edge[0][0], low, -tread.far]], {
					kind: KIND.step,
					panel: panel(u, v + 0.007, right, v + 0.322),
					pigment: scaled(pigment, 0.71 + 0.14 * this.bed.dice.roll())
				})
				this.bed.face(
					[
						[edge[0][0], tread.y, -tread.far - tread.run],
						[edge[1][0], tread.y, -tread.far - tread.run],
						edge[1],
						edge[0]
					],
					{kind: KIND.pale, panel: panel(u, 0.29, right, tread.isLanding ? 0.76 : 0.51), pigment}
				)
				if (this.bed.dice.roll() < 0.85) {
					this.bed.plank(edge[0], between(edge[0], edge[1], 0.37 + 0.63 * this.bed.dice.roll()), {
						height: 0.009,
						kind: KIND.plain,
						pigment: WORN,
						width: 0.017
					})
				}
			}
		)
	}

	private rim() {
		const edge = pipe(
			this.left,
			Array.zip(this.right),
			Array.flatMap((sides, index) => {
				const [left, right] = sides
				const points = Array.makeBy(3, part => {
					const share = part / 3
					const rise = 0.26 + Math.sin(0.95 * index + share) * 0.131 + 0.215 * this.bed.dice.roll()
					return [
						right.at[0] - 0.05 + 0.09 * this.bed.dice.roll(),
						right.at[1] + rise,
						right.at[2] - right.run * share
					] satisfies Vec3
				})
				const [x, y, z] = left.at
				this.bed.box([x - 0.41, y - 0.43, z - left.run / 2], [0.88, 1.14, left.run + 0.013], {top: KIND.water})
				if (index % 3 === 0) this.bed.leaves([x - 0.49, y + 0.09, z], 0.89, 0.561, {angle: 0.82, kind: KIND.lily})
				if (index % 3 === 2 || index === 0) this.bed.runner([x - 0.25, y + 0.174, z + 0.051], 1.39, 0.51, 0.28)
				return points
			})
		)
		const last = Array.last(this.right)
		return [...edge, ...Array.map(Array.fromOption(last), one => Tuple.make(one.at[0], this.top + 0.43, -this.exit))]
	}

	// The whole breach is one waving sheet of pigment.
	private breach() {
		const rim = this.rim()
		pipe(
			rim,
			Array.zip(Array.drop(rim, 1)),
			Array.forEach((pair, index) => {
				const [from, to] = pair
				const u = (index % 24) / 24
				const right = u + 1 / 24
				this.bed.face([from, to, add(to, UP, -3.3), add(from, UP, -3.3)], {
					kind: KIND.bleed,
					panel: panel(u, 0, right, 1)
				})
				this.bed.face([from, outer(from), outer(to), to], {
					kind: KIND.bleed,
					panel: panel(u, 0, right, 0.21),
					pigment: CREAM
				})
				this.bed.face([outer(from), outer(to), add(outer(to), UP, -3.3), add(outer(from), UP, -3.3)], {
					kind: KIND.bleed,
					panel: panel(u, 0, right, 1)
				})
				this.bed.plank(from, to, {height: 0.021, kind: KIND.plain, pigment: BRIGHT, width: 0.023})
				if (index % 5 === 0) this.bed.leaves(outer(from), 0.91, 0.54, {angle: -0.69, kind: KIND.rose})
			})
		)
		for (const from of Array.filter(rim, (_, index) => index === 0 || index === 18 || index === 36)) {
			const to = add(from, [0.76, 0.083, 0])
			this.bed.face([from, to, add(to, UP, -2.14), add(from, UP, -2.14)], {
				kind: KIND.bleed,
				panel: panel(0.3, 0, 0.62, 0.94)
			})
		}
	}
}
