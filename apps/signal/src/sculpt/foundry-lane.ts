// A road on arches with its kerbs and rails, and the house over a gate.
import {Array, Number, Option, pipe} from 'effect'

import {FRONT, WEAR} from './foundry-clay.ts'
import {moved, patch, sideways} from './foundry-kit.ts'
import type {Kit} from './foundry-kit.ts'
import {pave} from './foundry-paving.ts'
import {frame} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {between, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The road cut across at one of its points.
export type Section = {
	readonly along: number
	readonly at: Vec3
	readonly half: number
	readonly spot: ReturnType<typeof frame>
	readonly yaw: number
}

export type RoadOptions = {
	// The first section that stands on a pier, and how many it is to the next.
	readonly arches: readonly [number, number]
	// How coarse it may be: 0 is near.
	readonly detail?: number
	readonly points: readonly Vec3[]
	// The sections with a rail, on the left and on the right.
	readonly rails: readonly [readonly [number, number], readonly [number, number]]
	// The low walls that go their own way, away from the road's edge.
	readonly rims?: readonly (readonly Vec3[])[]
	// The sections that climb by steps.
	readonly rises?: readonly [number, number]
	// A paved road's dice.
	readonly seed: Option.Option<number>
	readonly widths: readonly number[]
	readonly yaws?: readonly number[]
}

function buildSteps(kit: Kit, near: Section, far: Section) {
	function edge(share: number, side: number, y: Option.Option<number> = Option.none()) {
		const at = between(near.spot(near.half * side), far.spot(far.half * side), share)
		return [at[0], Option.getOrElse(y, () => at[1]), at[2]] satisfies Vec3
	}
	for (const from of [0, 0.5]) {
		const to = from + 0.5
		const y = Option.some(edge(to, -1)[1] + 0.071)
		const p = edge(from, -1, y)
		const q = edge(from, 1, y)
		const b = edge(to, 1, y)
		const a = edge(to, -1, y)
		kit.face([p, q, b, a], WEAR.kerb)
		kit.face([add(p, UP, -0.194), add(q, UP, -0.194), q, p], WEAR.brick)
		kit.face([p, q, between(q, b, 0.115), between(p, a, 0.115)], WEAR.iron)
		kit.face([a, p, add(p, UP, -0.28), add(a, UP, -0.28)], WEAR.footing)
		kit.face([b, q, add(q, UP, -0.28), add(b, UP, -0.28)], WEAR.footing)
	}
}

class Rail {
	private readonly detail: number
	private readonly isPaved: boolean
	private readonly kit: Kit
	private readonly last: number
	// Metres along the road before which no other post stands.
	private next = 0
	private readonly range: readonly [number, number]
	private readonly side: number

	constructor(kit: Kit, road: RoadOptions, side: number) {
		this.kit = kit
		this.side = side
		this.last = road.points.length - 2
		this.range = road.rails[side === 1 ? 1 : 0]
		this.detail = road.detail ?? 0
		this.isPaved = Option.isSome(road.seed)
	}

	build(near: Section, far: Section, index: number) {
		const a = near.spot(this.side * near.half)
		const b = far.spot(this.side * far.half)
		this.kit.face([add(a, UP, -1.1), add(b, UP, -1.1), b, a], WEAR.kerb)
		this.kit.beam(add(a, UP, -0.124), add(b, UP, -0.124), 0.177, 0.218, WEAR.brick)
		if (!this.isAt(index)) return
		if (this.isPaved) this.kerb(near, far)
		const highA = add(a, UP, 0.674)
		const highB = add(b, UP, 0.674)
		this.kit.beam(highA, highB, 0.229, 0.243, WEAR.iron)
		if (near.along >= this.next || !this.isAt(Number.decrement(index))) {
			this.post(highA, near)
			this.next = near.along + 1.904
		}
		if (index === this.last || !this.isAt(Number.increment(index))) this.post(highB, far)
		const steps = Math.ceil((far.along - near.along) / 2.3)
		forRange(1, steps, step => {
			const share = step / steps
			const yaw = (1 - share) * near.yaw + share * far.yaw
			const at = between(a, b, share)
			this.post(between(highA, highB, share), {along: 0, at, half: 0.133, spot: frame(at, yaw), yaw})
		})
	}

	private isAt(index: number) {
		return index >= this.range[0] && index < this.range[1]
	}

	// An inlaid rim behind the uneven painted edge.
	private kerb(near: Section, far: Section) {
		const a = near.spot(this.side * near.half)
		const b = far.spot(this.side * far.half)
		const innerA = near.spot(this.side * (near.half - 0.36), 0.086)
		const innerB = far.spot(this.side * (far.half - 0.36), 0.086)
		const outerA = near.spot(this.side * (near.half + 0.13), 0.086)
		const outerB = far.spot(this.side * (far.half + 0.13), 0.086)
		this.kit.face([innerA, innerB, outerB, outerA], WEAR.iron)
		this.kit.face([innerB, innerA, add(innerA, UP, -0.28), add(innerB, UP, -0.28)], WEAR.iron)
		this.kit.face([outerA, outerB, add(outerB, UP, -1.23), add(outerA, UP, -1.23)], WEAR.kerb)
		this.kit.beam(add(a, UP, 0.085), add(b, UP, 0.085), 0.32, 0.128, WEAR.iron)
	}

	private post(top: Vec3, section: Section) {
		this.kit.beam(section.spot(this.side * (section.half - 0.133), -0.041), top, 0.263, 0.306, WEAR.iron)
		this.kit.box(top, [0.353, 0.319, 0.376], WEAR.iron, {yaw: section.yaw})
		if (this.detail >= 2) return
		const across = sideways(section.yaw)
		this.kit.drum(add(top, across, -0.192), add(top, across, 0.194), WEAR.iron, {
			end: 0.061,
			sides: this.detail === 0 ? 8 : 5,
			start: 0.063
		})
		this.kit.beam(
			section.spot(this.side * (section.half - 0.364), -0.069),
			add(top, UP, -0.053),
			0.117,
			0.149,
			WEAR.timber
		)
	}
}

// The bare slabs of a road nobody walks on.
function buildSlabs(kit: Kit, near: Section, far: Section) {
	const rows = Math.ceil((far.along - near.along) / 3.2)
	function at(side: number, share: number) {
		return between(near.spot(side * near.half), far.spot(side * far.half), share)
	}
	for (const row of Array.range(0, Number.decrement(rows))) {
		const from = row / rows
		const to = Number.increment(row) / rows
		kit.face([at(-1, from), at(1, from), at(1, to), at(-1, to)], WEAR.road)
	}
}

function buildArch(kit: Kit, near: Section, far: Section, detail: number) {
	const width = near.half * 1.788
	kit.box(near.spot(0, -18.48), [width, 35, 1.62], WEAR.brick, {taper: 0.89, yaw: near.yaw})
	kit.box(near.spot(0, -1.111), [width * 1.14, 0.886, 2.351], WEAR.kerb, {yaw: near.yaw})
	for (const side of [-1, 1]) {
		kit.box(near.spot(side * width * 0.43, -6.69), [width * 0.13, 11.44, 2.124], WEAR.footing, {yaw: near.yaw})
		kit.box(near.spot(side * width * 0.43, -9.41), [width * 0.191, 0.393, 2.61], WEAR.kerb, {yaw: near.yaw})
	}
	const back = add(near.at, far.at, -1)
	const long = Math.hypot(back[0], back[2])
	if (long < 3.12) return
	const yaw = Math.atan2(back[0], back[2]) + Math.PI * 0.5
	const foot = add(between(near.at, far.at, 0.5), UP, -15.08)
	kit.arch(
		foot,
		{deep: (near.half + far.half) * 0.921, high: 13.54, thick: 0.867, wide: long - 1.42},
		{parts: detail < 2 ? 14 : 7, yaw}
	)
	// What fills the corners between the arch and the road.
	const spot = frame(foot, yaw)
	const radius = (long - 1.42) * 0.5 + 0.378
	for (const side of [-1, 1]) {
		const z = side * (near.half + far.half) * 0.45
		forRange(0, 10, part => {
			const from = (part * Math.PI) / 10
			const to = (Number.increment(part) * Math.PI) / 10
			function low(turn: number) {
				return spot(radius * Math.cos(turn), 13.54 - (radius - 0.378) + radius * Math.sin(turn), z)
			}
			kit.face(
				[low(from), low(to), spot(radius * Math.cos(to), 14.471, z), spot(radius * Math.cos(from), 14.471, z)],
				WEAR.brick
			)
		})
	}
}

export function buildRoad(kit: Kit, road: RoadOptions) {
	const last = Number.decrement(road.points.length)
	const [, sections] = Array.mapAccum(road.points, 0, (along, at, index) => {
		const before = road.points[Number.max(0, Number.decrement(index))] ?? at
		const after = road.points[Number.min(last, Number.increment(index))] ?? at
		const yaw = road.yaws?.[index] ?? Math.atan2(before[0] - after[0], before[2] - after[2])
		const next = index === 0 ? 0 : along + Math.hypot(...add(at, before, -1))
		return [next, {along: next, at, half: (road.widths[index] ?? 0) * 0.5, spot: frame(at, yaw), yaw} satisfies Section]
	})
	const pairs = Array.zip(sections, Array.drop(sections, 1))
	for (const rim of road.rims ?? []) {
		Array.forEach(rim, (from, index) => {
			const top = add(from, UP, 0.68)
			for (const to of Array.fromNullishOr(rim[Number.increment(index)])) {
				kit.beam(top, add(to, UP, 0.68), 0.205, 0.207, WEAR.iron)
				kit.beam(add(from, UP, -0.38), add(to, UP, -0.38), 0.416, 0.977, WEAR.brick)
				kit.beam(add(from, UP, 0.27), add(to, UP, 0.27), 0.075, 0.115, WEAR.iron)
			}
			kit.beam(from, top, 0.258, 0.25, WEAR.iron)
			kit.box(top, [0.359, 0.317, 0.37], WEAR.iron)
		})
	}
	for (const seed of Option.toArray(road.seed)) pave(kit, sections, seed)
	const rises = road.rises ?? [0, 0]
	for (const pair of pipe(pairs, Array.drop(rises[0]), Array.take(rises[1] - rises[0]))) {
		buildSteps(kit, pair[0], pair[1])
	}
	const rails = [new Rail(kit, road, -1), new Rail(kit, road, 1)]
	Array.forEach(pairs, (one, index) => {
		const [near, far] = one
		for (const rail of rails) rail.build(near, far, index)
		kit.face(
			[near.spot(-near.half, -1.1), near.spot(near.half, -1.1), far.spot(far.half, -1.1), far.spot(-far.half, -1.1)],
			WEAR.brick
		)
		if (Option.isNone(road.seed)) buildSlabs(kit, near, far)
	})
	const [first, step] = road.arches
	Array.forEach(pairs, (one, index) => {
		const [near] = one
		if (index < first || (index - first) % step !== 0) return
		buildArch(kit, near, sections[Number.min(pairs.length, index + step)] ?? near, road.detail ?? 0)
	})
}

export function buildGatehouse(kit: Kit, options: {readonly isOpen: boolean}) {
	for (const side of [-1, 1]) {
		kit.box([side * 4.426, 5.63, -4.17], [4.148, 11.26, 7.982], WEAR.brick)
		kit.plate([side * 4.821, 2.584, -0.143], 3.063, 8.48, side === 1 ? WEAR.gatefront : FRONT + 3)
		kit.box([side * 6.081, 5.656, -0.43], [1.29, 11.611, 1.24], WEAR.footing, {cap: WEAR.iron, taper: 0.592})
		kit.box([side * 6.051, 8.647, -0.071], [1.558, 0.37, 1.746], WEAR.kerb)
		kit.box([side * 3.332, 3.669, -0.678], [0.689, 7.338, 1.925], WEAR.brick)
		kit.box([side * 3.271, 0.44, 0.391], [1.039, 0.899, 1.118], WEAR.kerb)
		kit.plate([side * 3.19, 1.831, 0.541], 0.873, 1.847, WEAR.shutters)
		kit.box([side * 3.19, 1.834, 0.53], [0.819, 0.141, 0.663], WEAR.iron)
		kit.box([side * 3.19, 3.642, 0.53], [0.836, 0.131, 0.663], WEAR.iron)
	}
	kit.box([0, 8.575, -4.117], [4.742, 5.63, 8.026], WEAR.brick)
	kit.box([0, 11.484, -4.119], [13.56, 0.64, 8.58], WEAR.kerb, {cap: WEAR.road})
	kit.plate([0, 6.113, 0.011], 5.771, 5.043, WEAR.gatefront)
	kit.arch([0, 0, -0.013], {deep: 0.816, high: 5.7, thick: 0.618, wide: 4.7}, {parts: 18})
	kit.arch([0, 0, -7.752], {deep: 0.77, high: 5.7, thick: 0.38, wide: 4.7}, {parts: 13})
	kit.box([0, 5.997, 0.527], [0.952, 1.326, 0.433], WEAR.iron, {cap: WEAR.kerb, taper: 1.286})
	kit.box([0, -0.13, -4.011], [5.52, 0.244, 9.23], WEAR.brick, {cap: WEAR.road})
	if (!options.isOpen) {
		kit.plate([0, 0.021, -0.077], 5.621, 5.73, WEAR.gate, {spots: patch(0.084, 0, 0.916, 0.91)})
		kit.plate([0, 0, -0.058], 0.037, 4.582, WEAR.glow)
		kit.plate([0, 0, -0.047], 4.7, 0.167, WEAR.glow)
	}
	kit.plate([-4.842, 0.021, -0.082], 1.493, 2.4, WEAR.shutters)
	forRange(-4, 5, index => {
		kit.box(moved([0, 12.227, -0.429], index * 1.423), [1.017, index % 2 === 0 ? 1.57 : 0.926, 0.899], WEAR.footing, {
			cap: WEAR.road,
			taper: 0.81
		})
	})
}
