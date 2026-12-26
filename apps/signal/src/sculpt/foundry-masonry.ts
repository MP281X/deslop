// The foundry's own ground: the pouring lane and its forecourt, the stairs past the gate, rock on both sides, and where its houses stand.
import {Array, Number, pipe} from 'effect'

import {Clay, WEAR, skip} from './foundry-clay.ts'
import {Decks} from './foundry-decks.ts'
import type {Cut} from './foundry-decks.ts'
import {buildCave, raiseBack, raiseHorizon, raiseShoulders, raiseValley} from './foundry-rock.ts'
import {scatterTools} from './foundry-tools.ts'
import {Dice, frame} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {between, clamp, forRange, soft} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

const LANE_END = 38
const ANGLE = -0.65
const MOUTH: Vec3 = [15.1, 0.57, -37.4]

type Ward = {readonly at: Vec3; readonly high: number; readonly wide: number; readonly yaw: number}
type Crane = {readonly at: Vec3; readonly hand: number; readonly size: number; readonly yaw: number}
type WardOptions = {readonly isWorking?: boolean; readonly windows: number}

export type Yard = ReturnType<typeof raiseMasonry>['yard']

function middleOf(index: number) {
	const share = index / LANE_END
	const bent = Number.max(0, (share - 0.23) / 0.77)
	const curve = bent * bent * (1.63 - 0.63 * bent)
	const drift = -3.11 * soft(index, 15, 24.5) * (1 - soft(index, 25.44, 37.5))
	return [
		MOUTH[0] * curve - 3.68 * Math.sin(Number.min(1, share / 0.69) * Math.PI * 0.99) ** 2 + drift * Math.cos(ANGLE),
		-1.24 * soft(index, 12, 20) + 1.81 * clamp((index - 30) / 6),
		-2 + (MOUTH[2] + 2) * share - drift * Math.sin(ANGLE)
	] satisfies Vec3
}

class Mason {
	readonly cave = new Clay()
	readonly clay = new Clay()
	readonly decks = new Decks()
	readonly forecourt = new Clay()
	readonly rock = new Clay()
	private cranes: readonly Crane[] = []
	private readonly dice = new Dice(1)
	private landings: readonly Vec3[] = []
	// The lane narrows from the forecourt to a bridge, and widens once more where the enemy waits.
	private readonly lane = Array.makeBy(Number.increment(LANE_END), index => {
		const at = middleOf(index)
		const back = index === 0 ? at : middleOf(Number.decrement(index))
		const next = index === LANE_END ? at : middleOf(Number.increment(index))
		const tangent = Math.atan2(back[0] - next[0], back[2] - next[2])
		const angle = tangent + (ANGLE - tangent) * soft(index, 14, 20) * 0.816
		return {
			angle,
			at,
			spot: frame(at, angle),
			width: 3.33 + 1.64 * Number.max(0, 1 - index / 13) + 3.27 * soft(index, 17, 22) * (1 - soft(index, 27, 31))
		} satisfies Cut
	})
	private wards: readonly Ward[] = []
	private readonly wheel: Vec3

	constructor() {
		this.wheel = [6.9, 32.1, -(108 + this.dice.within(0.9, 1.15) * 4)]
		skip(this.dice, 1)
	}

	// From end to end the dice fall in this order: another one moves every rock.
	build() {
		this.layLane()
		this.layForecourt()
		// What was once cast for both ladles, the pots' shed and the arches of the gate.
		skip(this.dice, 2 * 283 + 14 + 28)
		this.raiseGate()
		this.raiseStairs()
		raiseValley(this.rock, this.dice)
		buildCave(this.cave, this.dice)
		raiseShoulders(this.rock, this.dice)
		// Four rows of wards climb on each other's backs between the rock.
		this.raiseWards()
		raiseBack(this.rock, this.dice)
		this.raiseBanks()
		this.raiseFar()
		raiseHorizon(this.rock, this.dice)
	}

	private layLane() {
		pipe(
			this.lane,
			Array.zip(Array.drop(this.lane, 1)),
			Array.forEach((one, index) => {
				const [near, far] = one
				this.decks.span(
					near.at,
					far.at,
					near.width + far.width + 0.28,
					1.16,
					index >= 30 && index < 36 ? 'steps' : 'bridge',
					0.132
				)
				for (const side of [-1, 1]) {
					const from = near.spot(near.width * side)
					const to = far.spot(far.width * side)
					this.clay.beam(add(from, UP, -0.47), add(to, UP, -0.47), 0.39, 1.03, WEAR.brick)
					if (!(side === -1 ? index < 13 : index >= 23 && index < 26) && index < LANE_END - 2) {
						this.decks.span(add(from, UP, 0.81), add(to, UP, 0.81), 0.14, 0.93, 'rail')
					}
				}
			})
		)
		// The four arches the lane once stood on.
		skip(this.dice, 44)
	}

	private apron(at: Vec3, size: readonly [number, number], tiles: readonly [number, number], kind: string) {
		const [wide, deep] = size
		const [columns, rows] = tiles
		this.decks.add(at, [wide, deep, 1.15], kind)
		this.forecourt.box([at[0], at[1] - 0.632, at[2]], [wide, 1.018, deep], WEAR.flag)
		forRange(0, columns, column => {
			forRange(0, rows, row => {
				this.forecourt.box(
					[at[0] + wide * ((column + 0.5) / columns - 0.5), at[1] - 0.086, at[2] + deep * ((row + 0.5) / rows - 0.5)],
					[wide / columns - 0.009, 0.177, deep / rows - 0.009],
					WEAR.flag
				)
			})
		})
	}

	private layForecourt() {
		this.apron([-5.95, -0.032, -7.95], [7.9, 15.78], [5, 10], 'forge')
		this.apron([-2, -0.018, 1], [13.88, 6.89], [9, 4], 'apron')
		this.decks.add([-7.16, 1.234, -8.81], [4.24, 1.73, 1.37], 'vat')
	}

	private raiseGate() {
		const spot = frame(MOUTH, ANGLE)
		this.decks.add(spot(5.58, -0.093, 1.23), [3.55, 3.83, 0.54], 'landing', ANGLE)
		for (const side of [-1, 1]) this.decks.add(spot(side * 3.5, 6.32, -2.31), [3.22, 5.46, 7.36], 'gate', ANGLE)
		this.decks.add(spot(0, 6.29, -1.71), [10.23, 4.41, 1.64], 'wall', ANGLE)
	}

	private raiseStairs() {
		const foot = frame(MOUTH, ANGLE)(5.68, 0, 1.2)
		const second = add(foot, [6.94, 3.35, -4.88])
		const third = add(second, [-1.87, 3.1, -7.95])
		const top = add(third, [10.72, 4.14, -4.79])
		this.landings = [foot, second, third, top]
		for (const at of [second, third, top]) this.decks.add(at, [2.76, 2.76, 0.54], 'landing')
		this.flight(foot, second, 2.61, 'steps')
		this.flight(second, third, 2.49, 'plinth')
		this.flight(third, top, 2.48, 'plinth')
		Array.forEach(this.landings, (at, index) => {
			if (index !== 2) this.brace(at)
			if (index >= 2) this.ward(add(at, [5.7, 4.77, -4.15]), 7.6, 5.72, -0.71, {windows: 2})
		})
		forRange(1, 7, index => {
			this.ward(add(top, [index * 1.4, index * 3 - 3, -3 - index * 3.1]), 5.8, 24, -0.58, {
				isWorking: index % 2 === 0,
				windows: 2
			})
		})
	}

	private flight(low: Vec3, high: Vec3, wide: number, kind: string) {
		const way = Math.atan2(high[0] - low[0], high[2] - low[2])
		const from = frame(low, way)(0, 0, 1.31)
		const to = frame(high, way)(0, 0, -1.31)
		const yaw = Math.atan2(to[0] - from[0], to[2] - from[2])
		this.decks.span(from, to, wide, 0.62, kind)
		skip(this.dice, 2 * Math.ceil(Math.abs(to[1] - from[1]) / 0.171))
		for (const side of [-1, 1]) {
			const x = side * (wide * 0.5 - 0.09)
			const a = frame(from, yaw)(x, 0, 0.76)
			const b = frame(to, yaw)(x, 0, -0.76)
			this.clay.beam(add(a, UP, -0.45), add(b, UP, -0.45), 0.38, 0.67, WEAR.brick)
			this.clay.beam(add(a, UP, 0.8), add(b, UP, 0.8), 0.085, 0.11, WEAR.brick)
			forRange(0, 5, index => {
				this.clay.box(add(between(a, b, index / 4), UP, 0.4), [0.12, 0.84, 0.12], WEAR.brick, yaw)
			})
			this.decks.span(add(a, UP, 0.8), add(b, UP, 0.8), 0.14, 0.81, 'rail')
		}
	}

	// What holds a landing over the drop.
	private brace(at: Vec3) {
		for (const side of [-1.3, 1.3]) {
			this.clay.beam(add(at, [-1.98, -0.53, side]), add(at, [3.8, -7, side]), 0.65, 0.71, WEAR.brick)
			this.clay.beam(add(at, [1.1, -0.53, side]), add(at, [4.3, -4.61, side]), 0.39, 0.51, WEAR.brick)
		}
		this.clay.box(add(at, [3.76, -4.34, -0.6]), [2.16, 7.77, 3.1], WEAR.brick, 0.1)
	}

	// Where a block of the town stands. Its houses come later, but its dice are thrown here.
	private ward(at: Vec3, wide: number, high: number, yaw: number, options: WardOptions) {
		this.wards = [...this.wards, {at, high, wide, yaw}]
		skip(this.dice, 3)
		forRange(0, options.windows, index => {
			skip(this.dice, 7)
			if (this.dice.roll() < 0.56) skip(this.dice, 1)
			if (index > 0) skip(this.dice, 2)
		})
		if (options.isWorking === true) {
			const size = this.dice.within(3.9, 6.6)
			const hand = this.dice.roll() < 0.5 ? 1 : -1
			this.cranes = [...this.cranes, {at: frame(at, yaw)(wide * 0.41, 0, 0.2), hand, size, yaw}]
		}
		skip(this.dice, 10)
	}

	private raiseFar() {
		const spot = frame(MOUTH, ANGLE)
		forRange(0, 6, index => {
			this.ward(spot(-5.71 - index * 1.94, 5.64 - index * 0.79, -1 - index * 1.9), 5.48, 18, -0.52, {windows: 2})
		})
		forRange(0, 7, index => {
			this.ward([-9.9 - index * 0.217, -0.04 + index * 1.26, -18.54 - index * 4.13], 7.6, 18, 0.69, {
				isWorking: index === 4,
				windows: 2
			})
		})
		this.viaduct([-16, 5.74, -59], [21, 1.58, -73], 4.7)
		this.viaduct([-44, 21, -89], [6.68, 19.5, -101], 4.46)
		forRange(-3, 4, index => {
			this.ward(
				add(this.cap(), [index * 5.73, -Math.abs(index) * 0.81, -2.77 * Math.abs(index)]),
				6.22,
				55,
				-index * 0.061,
				{windows: 1}
			)
			skip(this.dice, 9)
		})
	}

	private raiseWards() {
		forRange(0, 8, index => {
			const z = -30 - index * 9.66
			const turn = this.dice.within(-0.16, 0.36)
			forRange(0, 3, row => {
				const at: Vec3 = [
					-10.14 - 5 * row + Number.max(0, index - 2) * 1.51,
					-5.9 + row * 5.61 + 1.16 * index,
					z - this.dice.within(0, 3)
				]
				this.ward(at, 11 + this.dice.within(-1, 2), row === 0 ? 33 : 6.48, 0.51 + turn, {
					isWorking: row === 2 && index % 2 === 0,
					windows: 3
				})
				if (row === 0) skip(this.dice, 1)
			})
		})
	}

	// Each row climbs on the back of the last, and the south stays open to the light.
	private raiseBanks() {
		for (const bank of [-1, 1]) {
			forRange(0, 12, row => {
				const x = bank < 0 ? -13 + Number.max(0, row - 3) * 1.69 : 19 + Number.max(0, row - 4) * 1.19
				forRange(0, 4, rank => {
					const at: Vec3 = [
						x + bank * (4.82 * rank + this.dice.within(-0.92, 1.9)),
						this.dice.within(-4, 1) + rank * 4.78 + row * 0.88,
						-39 - row * 6.14
					]
					if (bank === 1 && row < 4) return
					const spot = add(at, [0, 0, this.dice.within(-1.43, 2.18)])
					const wide = this.dice.within(6.9, 11.76)
					const high = this.dice.within(9, 24)
					skip(this.dice, 1)
					this.ward(spot, wide, high, -bank * this.dice.within(0.31, 0.82), {
						isWorking: rank === 3 && row % 3 === 0,
						windows: 2
					})
					if (rank === 0 || row % 3 === 0) skip(this.dice, 1)
				})
			})
		}
	}

	// A high road on arches that crosses the valley far behind.
	private viaduct(from: Vec3, to: Vec3, wide: number) {
		const yaw = Math.atan2(to[0] - from[0], to[2] - from[2])
		const long = Math.hypot(to[0] - from[0], to[2] - from[2])
		const arches = Math.ceil(long / 9.83)
		this.decks.span(from, to, wide, 0.71, 'viaduct')
		forRange(0, Number.increment(arches), index => {
			const at = between(from, to, index / arches)
			this.clay.box(add(at, UP, -20.4), [wide * 0.89, 40.5, 1.94], WEAR.brick, yaw)
			this.clay.box(add(at, UP, -1.34), [wide * 1.14, 0.68, 2.38], WEAR.brick, yaw)
			if (index === arches) return
			skip(this.dice, 8)
			this.clay.vault(
				add(between(from, to, (index + 0.5) / arches), UP, -14),
				yaw + Math.PI / 2,
				{deep: wide * 0.91, high: 13, thick: 0.83, wide: long / arches - 1.6},
				8,
				WEAR.brick
			)
		})
	}

	private cap() {
		return [this.wheel[0], 22.36, this.wheel[2] + 10] satisfies Vec3
	}

	yard() {
		return {
			angle: ANGLE,
			cap: this.cap(),
			cranes: this.cranes,
			fires: [
				[-6.48, 4.35 - 1.31, -8.51],
				[-8.35, 5.87 - 1.31 * 1.98, -21.8]
			] satisfies readonly Vec3[],
			landings: this.landings,
			lane: this.lane,
			mouth: MOUTH,
			start: [-0.85, 0, -5.95, 0, -0.098],
			wards: this.wards,
			wheel: this.wheel
		}
	}
}

export function raiseMasonry() {
	const mason = new Mason()
	mason.build()
	const yard = mason.yard()
	const tools = new Clay()
	scatterTools(tools, yard.lane)
	const river = new Clay()
	river.box([2, -24, -59], [360, 1.12, 390], WEAR.river)
	return {
		decks: mason.decks,
		sets: {cave: mason.cave, forecourt: mason.forecourt, masonry: mason.clay, river, rock: mason.rock, tools},
		yard
	}
}
