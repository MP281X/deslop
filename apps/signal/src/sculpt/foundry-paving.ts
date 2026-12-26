// The stones of a paved road, laid along its middle so that neither the joints nor the ruts break where the road bends.
import {Array, Function, Number, Option, pipe} from 'effect'

import {WEAR, skip} from './foundry-clay.ts'
import {nearest} from './foundry-faces.ts'
import type {Kit} from './foundry-kit.ts'
import type {Section} from './foundry-lane.ts'
import {Dice} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {between, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The point `x` of the half width from the middle and `s` metres along, on the worn surface.
function surfaceOf(road: readonly Section[], long: number) {
	const pairs = Array.zip(road, Array.drop(road, 1))
	return (x: number, s: number, y = 0) => {
		const wear = 1 - x * x
		const offset = x + 0.021 * wear * Math.sin(x * 17 + s * 1.729) + 0.021 * wear * Math.sin(s * 3.29 + x * 2.49)
		return pipe(
			pairs,
			Array.findFirst(pair => pair[1].along >= s),
			Option.orElse(() => Array.last(pairs)),
			Option.match({
				onNone: () => [0, 0, 0] satisfies Vec3,
				onSome: one => {
					const [near, far] = one
					const at = between(
						near.spot(offset * near.half, y),
						far.spot(offset * far.half, y),
						(s - near.along) / (far.along - near.along)
					)
					const ripple = 0.109 * Math.sin(x * 7.496 + s * 2.96) + 0.093 * Math.sin(x * 21.35 + s * 2.122)
					return [at[0], at[1], at[2] + Number.min(1, Number.min(s * 2, (long - s) * 2)) * ripple] satisfies Vec3
				}
			})
		)
	}
}

class Paver {
	private readonly dice: Dice
	private readonly kit: Kit
	private readonly long: number
	private readonly surface: ReturnType<typeof surfaceOf>
	private reached = 0

	constructor(kit: Kit, road: readonly Section[], seed: number) {
		this.kit = kit
		this.dice = new Dice(seed)
		this.long = Option.match(Array.last(road), {onNone: Function.constant(0), onSome: last => last.along})
		this.surface = surfaceOf(road, this.long)
	}

	// One row of stones from the start of the road to its end.
	row(left: number, right: number, edge: number) {
		this.reached = 0
		while (this.reached < this.long - 0.011) this.stone(left, right, edge)
	}

	// Where the next row begins, from the last one's edge.
	next(column: number, columns: number) {
		return -1 + (2 * (column + 0.731 + this.dice.roll() * 0.518)) / columns
	}

	private stone(left: number, right: number, edge: number) {
		const from = this.reached
		const to = Number.min(this.long, from + (from === 0 ? 0.14 : 0.36) + this.dice.roll() * 0.714)
		const gap = 0.00021 + this.dice.roll() * 0.00054
		const near = left + gap
		const far = right - gap
		const y = (this.dice.roll() - 0.47) * 0.021
		const rise = (this.dice.roll() - 0.48) * 0.031
		skip(this.dice, 1)
		const tilt = (this.dice.roll() - 0.5) * 0.021
		const a = this.surface(near, from + 0.003, y)
		const b = this.surface(far, from + 0.006, y + tilt)
		const c = this.surface(far, to - 0.003, y + rise)
		const d = this.surface(near, to - 0.005, y + rise - tilt)
		this.kit.face([a, b, c, d], WEAR.road)
		for (const side of [
			[a, b],
			[b, c],
			[d, a]
		] as const) {
			this.kit.face([add(side[0], UP, -0.07), add(side[1], UP, -0.07), side[1], side[0]], WEAR.brick)
		}
		if (edge !== 0 && this.dice.roll() < 0.36) this.rubble(edge, from, to)
		this.reached = to
	}

	private rubble(edge: number, from: number, to: number) {
		const at = this.surface(edge * (0.9 - this.dice.roll() * 0.069), from + 0.41 * (to - from))
		const count = Math.ceil(2 + this.dice.roll() * 4)
		forRange(0, count, () => {
			const yaw = Math.PI * 2 * this.dice.roll()
			const size = 0.021 + this.dice.roll() * 0.081
			const away = this.dice.roll() * 0.36
			const deep = size * (0.779 + this.dice.roll())
			const wear = this.dice.roll() > 0.5 ? WEAR.brick : WEAR.footing
			skip(this.dice, 1)
			this.kit.box(
				[at[0] + away * Math.cos(yaw), 0.008 + at[1], at[2] + away * Math.sin(yaw)],
				[size, size * 0.46, deep],
				wear,
				{cap: WEAR.road, taper: 0.37 + this.dice.roll() * 0.61, yaw}
			)
		})
	}
}

export function pave(kit: Kit, road: readonly Section[], seed: number) {
	const paver = new Paver(kit, road, seed)
	const columns = Number.max(
		3,
		nearest(Option.match(Array.head(road), {onNone: Function.constant(0), onSome: one => 2 * one.half}) / 0.784)
	)
	// The mortar the stones stand a few centimetres out of.
	for (const pair of Array.zip(road, Array.drop(road, 1))) {
		kit.face(
			[
				pair[0].spot(-pair[0].half, -0.046),
				pair[0].spot(pair[0].half, -0.046),
				pair[1].spot(pair[1].half, -0.046),
				pair[1].spot(-pair[1].half, -0.046)
			],
			WEAR.road
		)
	}
	Array.reduce(Array.range(0, Number.decrement(columns)), -1, (left, column) => {
		const isLast = column === Number.decrement(columns)
		const right = isLast ? 1 : paver.next(column, columns)
		const edge = isLast ? 1 : 0
		paver.row(left, right, column === 0 ? -1 : edge)
		return right
	})
}
