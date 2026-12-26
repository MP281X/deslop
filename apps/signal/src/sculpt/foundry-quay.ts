// The timber and iron of the working lane: ropes, lamps, cloths, the bridge over the lane, the hoist, crates and landings.
import {Number, Option} from 'effect'

import {CLOTH, WEAR} from './foundry-clay.ts'
import {moved, patch} from './foundry-kit.ts'
import type {Kit} from './foundry-kit.ts'
import {Dice, OUT, frame} from './vectors.ts'

import {UP, add} from '#hero/frames.ts'
import {between, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

type RopeOptions = {readonly thick?: number; readonly wear?: number}

// A rope that hangs between two points: gives back where a part of it is.
function hang(kit: Kit, from: Vec3, to: Vec3, dip: number, rope: RopeOptions = {}) {
	const thick = rope.thick ?? 0.044
	function at(share: number) {
		return add(between(from, to, share), UP, -dip * share * (1 - share) * 4)
	}
	forRange(0, 13, part => {
		kit.beam(at(part / 13), at(Number.increment(part) / 13), thick, thick, rope.wear ?? WEAR.iron)
	})
	return at
}

export function buildLamp(kit: Kit, from: Vec3, drop: number, size: number) {
	function at(x: number, y: number, z = 0) {
		return moved(from, size * x, size * y - drop, size * z)
	}
	kit.drum(from, at(0, 0.866), WEAR.iron, {end: 0.026, sides: 5, start: 0.029})
	kit.drum(at(0, 0.742), at(0, 0.493), WEAR.iron, {end: 0.952 * size, sides: 7, start: 0.71 * size})
	kit.drum(at(0, 0.44), at(0, -0.418), WEAR.glow, {end: 0.483 * size, sides: 9, start: 0.683 * size})
	kit.drum(at(0, -0.34), at(0, -0.507), WEAR.iron, {end: 0.61 * size, sides: 8, start: 0.68 * size})
	forRange(0, 4, index => {
		const x = Math.sin(index * Math.PI * 0.5 + 0.43)
		const z = Math.cos(index * Math.PI * 0.5 + 0.43)
		kit.beam(at(0.74 * x, 0.56, 0.74 * z), at(0.531 * x, -0.45, 0.531 * z), 0.049, 0.056, WEAR.timber)
	})
}

// A cloth on a part of a rope.
function drape(
	kit: Kit,
	rope: (share: number) => Vec3,
	cloth: {readonly from: number; readonly long: number; readonly to: number; readonly wear: number}
) {
	function at(column: number, row: number) {
		const x = column / 9
		const y = row / 4
		const top = rope(cloth.from + (cloth.to - cloth.from) * x)
		const sag = 0.872 + 0.164 * Math.sin(Math.PI * x) + 0.052 * Math.sin(column * 7.9 + cloth.long)
		return [
			top[0] + y * y * 0.29,
			top[1] - (cloth.long * sag * y + 0.036),
			top[2] + (0.119 * Math.sin(x * 11 + y * 1.3) * y + 0.38 * y * y)
		] satisfies Vec3
	}
	forRange(0, 9, column => {
		forRange(0, 4, row => {
			const right = Number.increment(column)
			const below = Number.increment(row)
			kit.face(
				[at(column, below), at(right, below), at(right, row), at(column, row)],
				cloth.wear,
				patch(column / 9, 1 - below / 4, right / 9, 1 - row / 4)
			)
		})
	})
}

export function buildGantry(kit: Kit, height: number) {
	const dice = new Dice(7)
	function deck(share: number, z = 0, y = 0) {
		return [
			share * 6.81,
			height + share * 0.749 - 0.358 * Math.cos(share * Math.PI * 0.5) + y,
			z + share * 0.423
		] satisfies Vec3
	}
	for (const side of [-1, 1]) {
		const x = side < 0 ? -5.54 : 4.29
		const z = side * 0.47
		kit.box([x, -6.118, z], [1.542, 12.681, 2.61], WEAR.brick, {taper: 0.87})
		kit.box([x, -0.476, z], [1.983, 0.58, 2.878], WEAR.kerb)
		for (const deep of [-0.835, 0.835]) {
			kit.beam([x + 0.08, -0.13, z + deep], [x, height + 1.311, z + deep], 0.307, 0.347, WEAR.timber)
			kit.beam([x, 1.661, z + deep], deck(side * 0.291, deep, -0.239), 0.224, 0.276, WEAR.timber)
			kit.beam([x, 2.881, z + deep], deck(side * 0.373, deep, -0.176), 0.073, 0.107, WEAR.iron)
		}
		forRange(0, 5, index => {
			kit.box([x, 1.76 + index * 0.833, z], [0.734, 0.118, 2.037], WEAR.iron)
		})
	}
	forRange(0, 16, part => {
		const from = Number.decrement(part / 8)
		const to = from + 0.125
		for (const z of [-0.83, 0.83]) {
			kit.beam(deck(from, z, -0.193), deck(to, z, -0.193), 0.236, 0.31, WEAR.timber)
			kit.beam(deck(from, z, 0.996), deck(to, z, 0.996), 0.091, 0.089, WEAR.timber)
			kit.beam(deck(from, z, 0.036), deck(to, z, 0.928), 0.057, 0.069, WEAR.iron)
			kit.beam(deck(from, z), deck(from, z, 1.084), 0.125, 0.114, WEAR.timber)
		}
		kit.beam(deck(from, 1.25, -0.36), deck(from, -1.25, -0.36), 0.128, 0.162, WEAR.timber)
		forRange(0, 3, plank => {
			const share = from + (plank + 0.5) / 24
			const back = deck(share, -1 - 0.097 * dice.roll())
			const front = deck(share, 0.979 + dice.roll() * 0.083)
			dice.roll()
			kit.beam(back, front, 0.25, 0.148, WEAR.timber)
		})
	})
	for (const share of [-0.79, -0.393, 0.148, 0.443]) {
		kit.beam(deck(share, 0.96, -0.3), deck(share, 0.96, 2.824), 0.131, 0.164, WEAR.timber)
	}
	const cable = hang(kit, deck(-0.79, 0.96, 2.824), deck(0.443, 0.96, 2.824), 1.692, {thick: 0.05})
	for (const pair of [
		[0.046, 0.23, 2.34, CLOTH.long],
		[0.27, 0.352, 1.43, CLOTH.short],
		[0.464, 0.633, 1.77, CLOTH.short],
		[0.667, 0.797, 2.16, CLOTH.long],
		[0.855, 0.914, 1.26, CLOTH.short]
	] as const) {
		drape(kit, cable, {from: pair[0], long: pair[2], to: pair[1], wear: pair[3]})
	}
	const line = hang(kit, deck(-0.831, 1.237, -0.41), deck(0.652, 1.237, -0.41), 0.527, {wear: WEAR.timber})
	for (const share of [0.19, 0.61, 0.828]) {
		buildLamp(kit, line(share), share < 0.5 ? 1.07 : 0.62, share < 0.5 ? 0.373 : 0.31)
	}
}

export function buildHoist(kit: Kit) {
	const foot: Vec3 = [-6.64, 0.01, 0]
	const cap: Vec3 = [-6.545, 8.36, 0.41]
	const nose: Vec3 = [1.737, 6.897, 0.93]
	const pivot: Vec3 = [-2.67, 6.22, 0.65]
	kit.box([-6.66, -3.94, 0], [2.171, 14.976, 2.956], WEAR.brick, {taper: 0.82})
	kit.box([-6.66, 1.82, 0], [2.291, 0.417, 3.151], WEAR.kerb)
	for (const side of [-0.56, 0.56]) {
		const top = add(cap, OUT, side)
		const low = add(foot, OUT, side)
		kit.beam(low, top, 0.521, 0.391, WEAR.timber)
		kit.beam(moved(low, 0, 2.281), moved(nose, -2.61, -0.58, side), 0.368, 0.31, WEAR.timber)
		kit.beam(moved(low, 0, 4.432), moved(nose, -3.819, -0.651, side), 0.153, 0.108, WEAR.iron)
		kit.beam(moved(top, -2.87, -3.022), moved(nose, 0.09, 0.147, side), 0.314, 0.374, WEAR.timber)
		hang(kit, top, moved(nose, -0.084, 0.178, side), 0.103, {thick: 0.053})
		hang(kit, moved(top, -2.87, -3.012), top, 0.16, {thick: 0.063})
	}
	forRange(0, 10, index => {
		const at = between(moved(cap, -2.87, -3.13), nose, index / 9)
		kit.beam(add(at, OUT, -0.812), add(at, OUT, 0.812), 0.114, 0.137, WEAR.timber)
	})
	kit.drum(add(pivot, OUT, -0.694), add(pivot, OUT, 0.694), WEAR.iron, {end: 0.369, sides: 9, start: 0.369})
	kit.drum(add(nose, OUT, -0.773), add(nose, OUT, 0.773), WEAR.iron, {end: 0.53, sides: 9, start: 0.53})
	kit.drum(add(nose, OUT, 0.76), add(nose, OUT, 0.911), WEAR.kerb, {end: 0.314, sides: 8, start: 0.314})
	hang(kit, nose, moved(cap, 0, -1.26, 0.615), 0.619)
	const chain = hang(kit, moved(nose, 0.01, -0.14, 0.358), moved(foot, 0.363, 5, 0.741), 0.425, {thick: 0.049})
	buildLamp(kit, chain(0.131), 0.768, 0.516)
	buildLamp(kit, chain(0.758), 1.021, 0.39)
}

export function buildFreight(kit: Kit, rows: number, seed: number) {
	const dice = new Dice(seed)
	forRange(0, rows, row => {
		const spot = frame([dice.roll() * 0.136, row * 1.111, 0], dice.roll() * 0.208 - 0.1)
		kit.box(spot(0, 0.517, 0), [1.476, 1.021, 1.134], WEAR.timber)
		for (const side of [-1, 1]) {
			const near = side * 0.59
			for (const end of [-1, 1]) {
				kit.beam(spot(near, 0.061, end * 0.59), spot(near, 1.063, end * 0.59), 0.146, 0.083, WEAR.iron)
				kit.beam(spot(end * 0.695, 0.063, near), spot(end * 0.695, 1.053, near), 0.098, 0.124, WEAR.iron)
				kit.beam(
					spot(-0.743, 0.55 + 0.472 * end, near),
					spot(0.74, 0.55 + 0.472 * end, near),
					0.099,
					0.089,
					WEAR.timber
				)
			}
			kit.beam(spot(-0.555, 0.131, near), spot(0.561, 1.021, near), 0.094, 0.12, WEAR.timber)
			kit.beam(spot(0.77 * side, 0.133, -0.517), spot(0.77 * side, 1.061, 0.511), 0.089, 0.1, WEAR.timber)
			kit.beam(spot(near, 1.071, -0.611), spot(near, 1.071, 0.61), 0.159, 0.078, WEAR.iron)
		}
	})
}

// The stones that ring the arch between both towers, and the posts behind them.
function buildPassage(kit: Kit, dice: Dice) {
	forRange(0, 17, index => {
		const from = (Math.PI * index) / 17 + 0.007
		const to = (Math.PI * Number.increment(index)) / 17 - 0.007
		const deep = 0.639 + 0.085 * dice.roll()
		const key = index === 8 ? 0.389 : 0
		dice.roll()
		function ring(z: number) {
			const corners = [
				[from, 1.919],
				[to, 1.919],
				[to, 2.382 + key],
				[from, 2.382 + key]
			] as const
			return (corner: number) => {
				const [turn, reach] = corners[corner % 4] ?? corners[0]
				return [reach * Math.cos(turn), 2.701 + reach * Math.sin(turn), z] satisfies Vec3
			}
		}
		kit.sides(4, ring(0.056), ring(deep + key), index === 8 ? WEAR.iron : WEAR.kerb)
	})
	for (const side of [-1, 1]) {
		forRange(0, 5, index => {
			kit.box([side * 2.162, 0.281 + index * 0.557, 0.41], [0.521, 0.544, 0.837], WEAR.kerb)
		})
		forRange(1, 4, index => {
			const z = -index * 1.662
			kit.box([side * 1.919, 1.323, z], [0.203, 2.876, 0.252], WEAR.brick)
			kit.box([side * 1.918, 2.598, z], [0.294, 0.213, 0.34], WEAR.kerb)
			if (index === 2) buildLamp(kit, [side * 1.479, 3.444, z], 0.709, 0.347)
		})
	}
}

function buildRoof(kit: Kit, at: Vec3, side: number) {
	const rise = side < 0 ? 2.891 : 1.684
	forRange(0, 4, index => {
		const spot = frame(at, index * Math.PI * 0.5)
		const x = index % 2 === 0 ? 1.972 : 3.331
		const z = index % 2 === 0 ? 3.288 : 1.946
		function slope(up: number, share: number) {
			const from = Number.decrement(2 * share)
			return spot(from * x * (1 - 0.79 * up), up * rise + 0.129 * from ** 4 * (1 - up), z * (1 - 0.64 * up))
		}
		forRange(0, 7, plate => {
			const from = plate / 7
			const to = Number.increment(plate) / 7
			kit.face([slope(0, from), slope(0, to), slope(1, to), slope(1, from)], WEAR.iron)
			kit.beam(slope(0, to), slope(1, to), 0.061, 0.071, WEAR.iron)
		})
	})
}

export function buildTowers(kit: Kit) {
	const dice = new Dice(391)
	for (const side of [-1, 1]) {
		const isTall = side < 0
		const top = isTall ? 12.67 : 10.3
		const x = side * 4.86
		kit.box([x, top * 0.5, -2.994], [3.08, top, 5.712], WEAR.brick, {taper: 0.87})
		forRange(0, 3, index => {
			const y = 2.013 + 2.971 * index
			kit.box([x, y, 0.021], [3.08, 0.334, 1.151], WEAR.kerb)
			kit.box([x, y - 0.312, 0.23], [3.27, 0.167, 0.921], WEAR.iron)
			if (y >= 5.04) return
			kit.plate([x, 0.32 + y, 0.004], 2.28, 2.341, WEAR.recess)
			for (const end of [-1, 1]) kit.box([x + 1.271 * end, y + 1.367, 0.035], [0.24, 2.792, 0.719], WEAR.footing)
		})
		kit.box([x, top + 0.077, -2.804], [3.55, 0.561, 6.171], WEAR.kerb)
		forRange(0, 28, () => {
			dice.roll()
		})
		buildRoof(kit, [x, top + 0.21, -2.841], side)
		kit.box([x, top + (isTall ? 3.08 : 1.883), -2.841], [1.16, 0.27, 2.557], WEAR.timber)
		forRange(0, 2, index => {
			const end = x + side * (index - 0.5) * 0.993
			kit.beam([end, top - 0.77, 0.511], [end, top + 0.46, -1.137], 0.134, 0.167, WEAR.iron)
		})
		forRange(0, 3, index => {
			kit.plate([x - 1.024 + index * 1.025, top - 1.467, -0.062], 0.623, 1.162, WEAR.shutters)
		})
		const inner = side * 3.721
		kit.box([inner, 1.731, 0.721], [1.78, 4.74, 2.777], WEAR.brick, {cap: WEAR.kerb, taper: 0.75})
		kit.box([inner, -0.51, 1.47], [2.16, 1.517, 2.411], WEAR.footing)
		kit.beam([inner, 0.421, 2.277], [inner, 6.022, 0.231], 0.91, 1.071, WEAR.brick)
		kit.box([inner, 0.471, 2.22], [1.72, 0.267, 1.064], WEAR.kerb)
		kit.box([inner, 1.359, 1.737], [1.459, 0.193, 1.041], WEAR.kerb)
		kit.beam([inner, 4.508, 0.621], [side * 1.889, 4.81, 1.201], 0.291, 0.179, WEAR.iron)
		kit.beam([inner, 3.569, 0.631], [side * 2.031, 4.864, 1.284], 0.191, 0.191, WEAR.timber)
		buildLamp(kit, [side * 2.054, 4.702, 1.228], 1.14, 0.418)
		drape(kit, hang(kit, [inner, 5.52, 0.47], [side * 6.225, 6.557, 0.615], 0.334), {
			from: 0.483,
			long: 2.884,
			to: 0.922,
			wear: CLOTH.long
		})
	}
	buildPassage(kit, dice)
}

export type LandingOptions = {
	readonly deep: number
	readonly hasLamp?: boolean
	readonly hasRail: boolean
	readonly wide: number
}

// A landing of planks between framed oak.
export function buildLanding(kit: Kit, landing: LandingOptions) {
	const x = landing.wide / 2
	const z = landing.deep / 2
	forRange(0, 7, index => {
		kit.box(
			[0, -0.619, ((index - 3) * landing.deep) / 7],
			[landing.wide + 0.061, 0.174, landing.deep / 7 - 0.018],
			WEAR.timber
		)
	})
	for (const side of [-1, 1]) {
		const post = side * (x - 0.033)
		const edge = side * z
		kit.box([post, -0.527, 0], [0.257, 0.583, landing.deep + 0.352], WEAR.iron)
		kit.box([0, -0.377, edge], [landing.wide + 0.297, 0.41, 0.243], WEAR.timber)
		kit.beam([post, -0.82, z + 0.24], [post, -0.82, -z - 0.31], 0.201, 0.38, WEAR.timber)
		kit.beam([x + 0.243, -0.86, edge], [-x - 0.244, -0.86, edge], 0.26, 0.36, WEAR.timber)
		kit.beam([x * 0.83, -2.698, edge * 0.76], [-x * 0.65, -0.87, edge * 0.77], 0.228, 0.294, WEAR.iron)
		forRange(0, 5, index => {
			const at = x * Number.decrement(index / 2)
			kit.drum([at, -0.421, edge], [at, -0.421, edge + side * 0.168], WEAR.iron, {end: 0.051, sides: 6, start: 0.041})
		})
	}
	forRange(0, 7, index => {
		kit.box([-x + (landing.wide * index) / 6, 0.046, z + 0.025], [landing.wide / 6 - 0.039, 0.181, 0.35], WEAR.kerb)
	})
	if (landing.hasRail) {
		kit.beam([-x, 1.06, z], [x, 1.06, z], 0.188, 0.192, WEAR.timber)
		kit.beam([-x, 0.618, z], [x, 0.618, z], 0.147, 0.087, WEAR.iron)
		for (const side of [-1, 0, 1]) {
			const at: Vec3 = [side * (x - 0.058), 0.64, z]
			kit.box(at, [0.179, 1.381, 0.227], WEAR.timber)
			kit.box(add(at, UP, 0.586), [0.233, 0.166, 0.296], WEAR.iron)
		}
	}
	if (landing.hasLamp !== true) return
	kit.beam([-x - 0.036, -0.959, -z], [-x - 0.036, -0.971, z], 0.329, 0.185, WEAR.iron)
	buildLamp(kit, [-x - 0.026, -0.939, 0.42 * z], 1.013, 0.394)
	hang(kit, [-x - 0.117, -0.75, -z], [-x - 0.117, -0.75, z], 0.196, {thick: 0.053})
	kit.plate([-x, -0.841, -0.681], 1.2, 1.231, CLOTH.long, {yaw: Math.PI / 2})
}

// A pier of cut stone, eight-sided and thinner towards its top.
export function buildPier(kit: Kit, pier: {readonly deep: number; readonly high: number; readonly wide: number}) {
	const half = pier.wide * 0.56
	const foot = pier.deep * 0.546
	function ring(y: number, share: number) {
		const corners = [
			[-half * 0.76 * share, foot * share],
			[half * 0.76 * share, foot * share],
			[half * share, foot * 0.73 * share],
			[half * share, -foot * 0.73 * share],
			[half * 0.83 * share, -foot * share],
			[-half * 0.83 * share, -foot * share],
			[-half * share, -foot * 0.75 * share],
			[-half * share, foot * 0.73 * share]
		] as const
		return (index: number) => {
			const [x, z] = corners[index % 8] ?? corners[0]
			return [x, y, z] satisfies Vec3
		}
	}
	function course(index: number) {
		return ring((index * pier.high) / 7, 1 - index * 0.034)
	}
	forRange(1, 8, index => {
		kit.sides(
			8,
			course(Number.decrement(index)),
			course(index),
			index % 3 === 2 ? WEAR.brick : WEAR.footing,
			Option.none()
		)
	})
	for (const index of [0, 2, 6]) {
		const y = (pier.high * index) / 7
		const share = 1 - index * 0.034
		kit.sides(8, ring(y, share + 0.072), ring(y + 0.146, share + 0.087), WEAR.iron, Option.none())
		kit.sides(8, ring(y + 0.135, share + 0.059), ring(y + 0.253, share + 0.064), WEAR.kerb, Option.none())
	}
	kit.box([0, pier.high + 0.016, 0], [pier.wide * 0.931, 0.161, pier.deep * 0.954], WEAR.timber)
	for (const side of [-0.766, 0.766]) {
		kit.beam(
			[side * half, 0, foot + 0.06],
			[side * half * 0.76, pier.high, 0.766 * foot + 0.068],
			0.113,
			0.221,
			WEAR.iron
		)
		for (const index of [1, 3, 5]) {
			const share = 1 - 0.034 * index
			const at: Vec3 = [side * half * share, (index * pier.high) / 7, share * foot + 0.081]
			kit.drum(add(at, OUT, -0.061), add(at, OUT, 0.116), WEAR.iron, {end: 0.078, sides: 7, start: 0.088})
		}
	}
}

// The stepped feet of both gate towers.
export function buildButtresses(kit: Kit) {
	for (const side of [-1, 1]) {
		const x = side * 3.71
		forRange(0, 6, index => {
			const z = 2.622 - 0.228 * index
			const y = index * 0.71
			const wide = 1.328 - 0.093 * index
			kit.box([x, y + 0.31, z], [wide, 0.677, 0.637], WEAR.brick, {cap: WEAR.kerb, taper: 0.94})
			kit.box([x, y + 0.069, z + 0.04], [wide + 0.044, 0.143, 0.686], WEAR.kerb)
			for (const end of [-1, 1]) {
				const at = x + end * wide * 0.351
				kit.beam([at, y, z + 0.334], [at, y + 0.62, z + 0.273], 0.127, 0.106, WEAR.iron)
			}
		})
		kit.box([x, 0.088, 2.81], [1.721, 0.859, 0.932], WEAR.footing)
		kit.box([x, 0.497, 2.737], [1.726, 0.222, 1.142], WEAR.kerb)
		const inner = side * 2.661
		kit.beam([inner, 4.267, 0.694], [inner, 5.571, 1.281], 0.217, 0.311, WEAR.iron)
	}
}
