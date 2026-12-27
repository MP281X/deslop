// What grows in the garden: lemon trees, their pots, petals on the floor and the dark groves beyond the walls.
import {Array, Number} from 'effect'

import {KIND, WHITE, hex, panel} from './garden-bed.ts'
import type {Bed} from './garden-bed.ts'
import {TAU, Dice, frame, scaled} from './vectors.ts'

import {add} from '#hero/frames.ts'
import {between, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// The four kinds of old tree: an oval, a tall split one, a flat parasol, and a low weeping one.
const TREES = [
	{branch: 0.22, crown: 0.94, height: 1.65, lift: 0.12, wide: 1.18},
	{branch: 0.49, crown: 0.97, height: 2.13, lift: 0.54, wide: 0.88},
	{branch: 0.39, crown: 0.72, height: 1.82, lift: 0.24, wide: 1.1},
	{branch: 0.24, crown: 0.9, height: 1.52, lift: 0.31, wide: 1.01}
] as const
const EARTH = hex(0x27_20_2a)
const SHADOW = hex(0x0b_14_31)

export type Bough = {
	readonly angle: number
	readonly isFlipped: boolean
	readonly kind: number
	readonly pigment: Vec3
	readonly tilt: number
}

// A drooping spray of leaves. Its broad tip and torn edges use the full painting; nothing is turned towards the camera.
export function bough(bed: Bed, at: Vec3, reach: Vec3, own: Bough) {
	const spot = frame(at, own.angle)
	function point(u: number, v: number) {
		const turn = (u - 0.5) * 2.31
		const wide = 1 - 0.21 * Number.decrement(2 * v) ** 2
		const fall = 0.17 * Math.sin(u * Math.PI)
		return spot(
			reach[0] * Math.sin(turn) * wide,
			reach[1] * (1 - 2 * v + own.tilt * (u - 0.5) + fall - 0.14 * Math.sin(6 * u + own.angle)),
			reach[2] * (Math.cos(turn) * (0.73 + 0.34 * wide) - 0.53 * (1 - v) ** 2)
		)
	}
	function across(u: number) {
		return own.isFlipped ? 1 - u : u
	}
	forRange(0, 4, row => {
		forRange(0, 6, column => {
			const u = column / 6
			const v = row / 4
			const right = Number.increment(column) / 6
			const low = Number.increment(row) / 4
			bed.face([point(u, v), point(right, v), point(right, low), point(u, low)], {
				kind: own.kind,
				panel: panel(across(u), v, across(right), low),
				pigment: own.pigment
			})
		})
	})
}

// The dark closed mass inside the leaves.
export function core(bed: Bed, at: Vec3, reach: Vec3, angle: number, pigment: Vec3) {
	const spot = frame(at, angle)
	function point(column: number, row: number) {
		const turn = (column * TAU) / 6
		const down = (Math.PI * row) / 4
		const wide = Math.sin(down) * (0.97 + 0.098 * Math.sin(3 * turn + 0.87 * row + angle))
		return spot(
			reach[0] * wide * Math.cos(turn),
			reach[1] * (Math.cos(down) + wide * 0.14 * Math.sin(2 * turn + angle)),
			reach[2] * wide * Math.sin(turn)
		)
	}
	forRange(0, 6, column => {
		forRange(0, 4, row => {
			const left = 1 - Math.abs(1 - (column * 2) / 6)
			const right = 1 - Math.abs(1 - (Number.increment(column) * 2) / 6)
			const next = Number.increment(column)
			const low = Number.increment(row)
			bed.face([point(column, row), point(next, row), point(next, low), point(column, low)], {
				kind: KIND.core,
				panel: panel(0.175 + 0.64 * left, 0.21 + row * 0.125, 0.175 + 0.64 * right, 0.335 + row * 0.125),
				pigment: scaled(pigment, (1.04 - (0.47 * row) / 4) * (0.9 + 0.13 * Math.sin((column * TAU) / 6 + 0.7)))
			})
		})
	})
}

// The old stock leans. A tree throws its own dice, from where it stands.
export function tree(bed: Bed, at: Vec3, size: number, pigment: Vec3) {
	const [x, y, z] = at
	const seed = Number.round(15_636 * x + 81_327 * z + 367 * y, 0)
	const dice = new Dice(seed)
	const type = Math.abs(seed) % 4
	const own = TREES[type] ?? TREES[0]
	const angle = dice.roll() * TAU
	const wide = size * (0.83 + 0.29 * dice.roll()) * own.wide
	const high = size * (y < 4.8 ? own.height : 1.63) + 0.11 * dice.roll()
	const spot = frame(at, angle)
	const bend = (0.085 + dice.roll() * 0.25) * size
	const elbow = spot(bend * 0.49, (high + 0.64 * size) / 2, 0.05 * size)
	const split = spot(bend, high - 0.32 * size, -0.035 * size)
	const bark = {kind: KIND.timber, pigment: scaled(pigment, 0.61)}
	bed.drum(spot(0, 0.625 * size), elbow, {...bark, end: 0.051 * size, radius: 0.072 * size, sides: 7})
	bed.drum(elbow, split, {...bark, end: 0.044 * size, radius: 0.052 * size, sides: 6})
	const count = type === 1 ? 4 : 3
	forRange(0, count, index => {
		const way = angle + ((index + dice.roll() * 0.21) * TAU) / count
		const radius = wide * ((index === 0 ? 0.87 : 0.5) + 0.147 * dice.roll())
		const lift = size * (own.branch * Math.cos(2 * way + angle) + 0.155 * dice.roll())
		const tipX = x + bend * Math.cos(angle) + Math.sin(way) * radius
		const tipY = y + high + lift
		const tipZ = z - bend * Math.sin(angle) + Math.cos(way) * radius
		const start = index === 1 ? elbow : split
		const joint = add(between(start, [tipX, tipY, tipZ], 0.51), [0, 0.061 * size, 0])
		bed.drum(start, joint, {...bark, end: 0.029 * size, radius: 0.039 * size, sides: 5})
		bed.drum(joint, [tipX, tipY, tipZ], {...bark, end: 0.013 * size, radius: 0.029 * size, sides: 5})
		const mass = (0.325 + 0.215 * dice.roll()) * size
		const light = scaled(pigment, (0.8 + 0.23 * dice.roll()) * (1 + lift * 0.18))
		const turn = way + 0.49 * dice.roll() - 0.21
		core(bed, [tipX, tipY, tipZ], [mass * 0.74, mass * 0.53, mass * 0.69], turn, light)
		const kind = dice.roll() < 0.52 ? KIND.lemon : KIND.canopy
		const tilt = dice.roll() * 1.35 - 0.675
		bough(bed, [tipX, tipY - 0.019, tipZ], [mass * 1.33, mass * (type === 3 ? 1.43 : 1.12), mass * 0.94], {
			angle: turn,
			isFlipped: index % 2 === 1,
			kind,
			pigment: light,
			tilt
		})
		if (index === 0 || index === 2) {
			const side = turn + (index === 0 ? 0.82 : -0.74)
			bough(
				bed,
				[tipX + 0.31 * mass * Math.sin(side), tipY - 0.21 * mass, tipZ + 0.31 * mass * Math.cos(side)],
				[0.92 * mass, 0.88 * mass, mass * 0.83],
				{angle: side, isFlipped: true, kind: KIND.lemon, pigment: scaled(light, 0.93), tilt: index === 0 ? -0.92 : 0.81}
			)
			bough(bed, [tipX, tipY + 0.02, tipZ], [mass * 1.33, mass * 1.11, mass * 0.83], {
				angle: turn + Math.PI,
				isFlipped: index === 2,
				kind: KIND.lemon,
				pigment: scaled(light, 0.88),
				tilt: 0.56 - dice.roll()
			})
		}
	})
	const top = spot(
		bend * 0.7 + size * (type === 2 ? -0.31 : 0.15),
		high + size * own.lift,
		size * (type === 1 ? -0.22 : 0.06)
	)
	bed.drum(split, top, {...bark, end: 0.012 * size, radius: 0.034 * size, sides: 5})
	const peak = wide * own.crown
	core(bed, top, [peak * 0.51, size * 0.29, peak * 0.43], angle, scaled(pigment, 1.04))
	forRange(0, 3, index => {
		const reach = [peak * (0.71 + 0.2 * dice.roll()), size * (0.38 + 0.19 * dice.roll()), peak * 0.59] as const
		bough(bed, add(top, [0, 0.04 * size, 0]), reach, {
			angle: angle + (index * TAU) / 3,
			isFlipped: index === 1,
			kind: index === 0 ? KIND.lemon : KIND.canopy,
			pigment: scaled(pigment, 1.019),
			tilt: 0.67 - dice.roll() * 1.34
		})
	})
}

export type PotOptions = {readonly isBare?: boolean; readonly isOnRoof?: boolean; readonly pigment?: Vec3}

export function pot(bed: Bed, at: Vec3, size = 1, options: PotOptions = {}) {
	const pigment = options.pigment ?? WHITE
	const [x, y, z] = at
	const wide = size * 0.66
	const deep = size * 0.53
	const low = y + 0.012
	bed.face(
		[
			[x - wide, low, z - deep],
			[x + wide, low, z - deep],
			[x + wide, low, z + deep],
			[x - wide, low, z + deep]
		],
		{isSolid: options.isOnRoof ?? false, kind: KIND.shade, pigment: SHADOW}
	)
	function up(height: number) {
		return [x, y + height * size, z] satisfies Vec3
	}
	bed.drum(at, up(0.59), {end: 0.36 * size, kind: KIND.clay, pigment, radius: 0.24 * size, sides: 14})
	bed.drum(up(0.52), up(0.644), {
		end: 0.395 * size,
		kind: KIND.clay,
		pigment: scaled(pigment, 1.15),
		radius: 0.387 * size,
		sides: 14
	})
	bed.drum(up(0.643), up(0.65), {end: 0.34 * size, kind: KIND.plain, pigment: EARTH, radius: 0.34 * size, sides: 14})
	if (!(options.isBare ?? false)) tree(bed, at, size, pigment)
}

// A lemon tree in its pot with lilies around the foot, and the room it takes.
export function orchard(bed: Bed, at: Vec3, size: number) {
	bed.guard(at[0], at[2], 0.784 * size, 0.784 * size)
	pot(bed, at, size)
	forRange(0, 3, () => {
		const angle = bed.dice.roll() * TAU
		bed.leaves(
			add(at, [0.39 * size * Math.sin(angle), 0.19 * size, 0.39 * size * Math.cos(angle)]),
			0.82 * size,
			0.69 * size,
			{angle, bend: 0.16, kind: KIND.lily}
		)
	})
}

// Fallen on the floor, and every fourth one still in the wind.
export function petals(bed: Bed, at: Vec3, reach: number, pigment: Vec3) {
	forRange(0, 21, index => {
		const angle = bed.dice.roll() * TAU
		const far = reach * bed.dice.roll()
		const spot = frame([at[0] + Math.sin(angle) * far, at[1] + 0.012, at[2] + Math.cos(angle) * far], angle)
		bed.face([spot(-0.061, 0, 0), spot(0.003, 0.01, -0.032), spot(0.069, 0.016, 0), spot(0.003, 0.005, 0.034)], {
			pigment: scaled(pigment, 0.72 + bed.dice.roll() * 0.36)
		})
		if (index % 4 === 0) {
			const high = spot(0, 4)
			bed.face([high, add(high, [0.058, 0.01, 0]), add(high, [0.036, 0.051, 0])], {kind: KIND.petal, pigment})
		}
	})
}

// A pillar of the old city with cypresses on it, out of reach.
export function grove(bed: Bed, at: Vec3, size: number) {
	const [x, y, z] = at
	bed.box([x, y - 10, z], [size * 3.86, 20.01, size * 0.94], {kind: KIND.arcade, pigment: [0.66, 0.72, 0.75]})
	bed.box([x, y - 0.07, z], [size * 3.88, 0.21, size * 0.98], {pigment: [0.74, 0.81, 0.92]})
	forRange(0, 5, index => {
		const middle = [
			x + (index - 2) * size * 0.54,
			y + size * 0.61 + bed.dice.roll() * 0.61,
			z + bed.dice.roll()
		] satisfies Vec3
		const height = size * (1.21 + bed.dice.roll() * 0.83)
		const pigment = scaled(WHITE, 0.67 + bed.dice.roll() * 0.43)
		bed.leaves(middle, size * 1.61, height, {angle: bed.dice.roll() - 0.5, bend: 0.11, kind: KIND.cypress, pigment})
	})
	for (const _ of Array.range(1, 4)) {
		const middle = [x + size * (bed.dice.roll() - 0.5), y + 0.4, z + 0.54 + bed.dice.roll()] satisfies Vec3
		bed.leaves(middle, size * 1.32, size * 1.09, {angle: bed.dice.roll() - 0.5, bend: 0.21, isRound: true})
	}
}
