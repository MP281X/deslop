// What hangs, lies and rots around the piers: nets, sails, foam, rocks, masts, wrecks and ribs.
import {Array, Number, Tuple, pipe} from 'effect'

import {KIND} from './harbour-clay.ts'
import type {Clay} from './harbour-clay.ts'
import {Dice, OUT, distance, frame, scaled, toward} from './vectors.ts'

import {UP, add, cross, unit} from '#hero/frames.ts'
import {between, clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How far up a rock each of its ledges lies, and how wide it still is there. The second face up is the dark one.
const LEDGES = [
	[0, 1.14],
	[0.42, 0.823],
	[0.49, 0.602],
	[0.78, 0.41],
	[0.975, 0.15],
	[1, 0]
] as const
const ROCK_SIDES = 8

type Tooth = {
	readonly at: Vec3
	readonly depth: number
	readonly height: number
	readonly lean: number
	readonly width: number
}

// A torn fishing net between two points: only its threads are made.
export function net(clay: Clay, from: Vec3, to: Vec3, drop: number) {
	const across = Number.round(distance(from, to) / 0.32, 0)
	const down = Number.round(drop / 0.35, 0)
	function knot(i: number, j: number) {
		const f = i / across
		const t = j / down
		const belly = Math.sin(f * Math.PI)
		return add(between(from, to, f), [
			-2.15 * t * t + 0.18 * Math.sin(12 * f + 3 * t) * Math.sin(t * Math.PI),
			-drop * (0.146 * belly + t * 0.79 + 0.018 * Math.sin(f * 21 + t * 3)),
			0.78 * t + 0.39 * belly * t
		])
	}
	forRange(0, Number.increment(down), j => {
		forRange(0, Number.increment(across), i => {
			if (j > down * 0.77 && Math.sin(i * 1.7) > 0.88) return
			if (i < across && j < down * 0.92) {
				clay.stroke(knot(i, j), knot(Number.increment(i), j), {
					end: 0.018,
					kind: KIND.rope,
					radius: 0.023,
					shade: 2.62,
					sides: 3,
					sway: (0.43 * j) / down
				})
			}
			if (j < down && !(j > down * 0.89 && i % 2 === 0)) {
				clay.stroke(knot(i, j), knot(i, Number.increment(j)), {
					kind: KIND.rope,
					radius: 0.022,
					shade: 2.52,
					sides: 3,
					sway: (0.45 * j) / down
				})
			}
		})
	})
}

type Weave = {readonly columns: number; readonly rows: number}

// One patch of a hanging sheet: its upper edge is held and its lower one moves with the wind.
function waving(
	clay: Clay,
	spot: (column: number, row: number) => Vec3,
	size: Weave,
	at: readonly [number, number],
	paint: {readonly kind: number; readonly shade?: number}
) {
	const [i, j] = at
	const right = Number.increment(i)
	const low = Number.increment(j)
	function sway(column: number, row: number) {
		return (row / size.rows) * Math.sin((column / size.columns) * Math.PI)
	}
	clay.quad([spot(i, j), spot(right, j), spot(right, low), spot(i, low)], {
		...paint,
		patch: [i / size.columns, j / size.rows, right / size.columns, low / size.rows],
		sway: [sway(i, j), sway(right, j), sway(right, low), sway(i, low)]
	})
}

// A ragged sail or banner with a gilt upper edge and threads at the lower one.
export function sail(clay: Clay, from: Vec3, to: Vec3, drop: number, shade = 1) {
	const columns = 22
	const rows = 4
	const size = {columns, rows}
	function corner(i: number, j: number) {
		const f = i / columns
		const y = j / rows
		const belly = Math.sin(f * Math.PI)
		const end = 0.75 - 0.32 * Math.abs(Number.decrement(2 * f)) + 0.11 * Math.sin(6.3 * f) + 0.044 * Math.sin(f * 34)
		return add(between(from, to, f), [0.064 * y, -drop * (0.38 * belly + y * end), 0.23 * belly + 0.17 * y])
	}
	forRange(0, columns, i => {
		forRange(0, rows, j => {
			waving(clay, corner, size, [i, j], {kind: KIND.cloth, shade: shade * (0.98 - (0.26 * j) / rows)})
			if (j === 0) {
				clay.stroke(corner(i, j), corner(Number.increment(i), j), {
					end: 0.021,
					kind: KIND.gilt,
					radius: 0.023,
					sides: 3
				})
			}
			if (j === Number.decrement(rows) && i % 3 === 0) {
				const hem = corner(i, rows)
				clay.stroke(hem, add(hem, [0.03, -clay.dice.within(0.08, 0.24), 0.03]), {
					end: 0.001,
					kind: KIND.cloth,
					radius: 0.016,
					shade: 0.68,
					sides: 3
				})
			}
		})
	})
}

// A crest of foam on the water.
export function foam(clay: Clay, from: Vec3, to: Vec3, drop: number, columns: number) {
	const size = {columns, rows: 3}
	const away = unit(cross(add(to, from, -1), UP))
	forRange(0, columns, i => {
		forRange(0, size.rows, j => {
			waving(
				clay,
				(column, row) => {
					const belly = Math.sin((Math.PI * column) / columns)
					const t = row / size.rows
					return add(
						add(between(from, to, column / columns), UP, -drop * t - 0.09 * drop * belly),
						away,
						belly * drop * (0.08 + t * 0.14)
					)
				},
				size,
				[i, j],
				{kind: KIND.foam}
			)
		})
	})
}

type Edge = {readonly break: number; readonly light: number; readonly x: number; readonly z: number}

// One sheared tooth of a rock, broken along the same bedding plane as its neighbours.
function tooth(clay: Clay, noise: Dice, shape: Tooth, angle: number) {
	const turn = angle + noise.roll() * 0.3
	const sides = Array.makeBy(ROCK_SIDES, side => {
		const way = turn + Math.PI * (0.03 + (2 * side) / ROCK_SIDES)
		const size = 0.81 + 0.32 * noise.roll()
		return {break: noise.roll() * 0.21, light: noise.roll(), x: Math.cos(way) * size, z: Math.sin(way) * size}
	})
	const rise = shape.lean + 0.13
	const scale =
		(0.45 / pipe(shape.width, Number.max(shape.depth), Number.max(shape.height * 0.56))) *
		(0.91 + 0.08 * Math.sin(angle * 0.268))
	const middle = add(shape.at, [shape.width * rise * 0.5, shape.height * 0.5, -shape.depth * 0.11])
	function corner(ledge: readonly [number, number], side: Edge, index: number) {
		const wide = ledge[1]
		const cut = (0.18 * side.x + 0.09 * side.z + side.break - 0.182) * Number.min(1, 2.7 * wide)
		return add(shape.at, [
			shape.width * (rise * ledge[0] + side.x * wide + (index === 5 ? -0.08 * wide : 0)),
			shape.height * (ledge[0] + cut),
			shape.depth * (side.z * wide - 0.22 * ledge[0])
		])
	}
	pipe(
		LEDGES,
		Array.zip(Array.drop(LEDGES, 1)),
		Array.forEach((pair, step) => {
			Array.forEach(sides, (side, index) => {
				const next = Number.increment(index) % ROCK_SIDES
				const beside = sides[next] ?? side
				const face = [
					corner(pair[1], side, index),
					corner(pair[1], beside, next),
					corner(pair[0], beside, next),
					corner(pair[0], side, index)
				] as const
				clay.quad(face, {kind: KIND.rock, shade: (0.67 + 0.42 * side.light) * (step === 1 ? 0.6 : 1)})
				// Projected onto the cliff's dominant plane, in metres: no pinching at a knife-edge, no mirrored light along the strata.
				clay.places.drop(8)
				const slope = unit(cross(add(face[3], face[0], -1), add(face[2], face[3], -1)))
				const isLevel = Math.abs(slope[1]) > 0.76
				const isAcross = isLevel || Math.abs(slope[2]) > Math.abs(slope[0])
				for (const point of face) {
					const from = add(point, middle, -1)
					const u = isAcross ? from[0] : from[2]
					const v = isLevel ? from[2] : -from[1]
					clay.places.add(clamp(0.5 + scale * (u + 0.062 * v), 0.006, 0.994), clamp(0.5 + scale * v, 0.006, 0.994))
				}
			})
		})
	)
}

// Three teeth of one stack. Their dice are their own, so a rock leaves the rest of the coast as it is.
export function rock(clay: Clay, at: Vec3, size: Vec3, lean = 0.3) {
	const seed = clay.dice.within(0, 5)
	const noise = new Dice(Number.round(seed * 67_391, 0))
	forRange(0, 63, () => {
		clay.dice.roll()
	})
	tooth(clay, noise, {at, depth: size[2], height: size[1], lean, width: size[0]}, seed)
	for (const side of [-1, 1]) {
		const way = seed + side * 1.52
		tooth(
			clay,
			noise,
			{
				at: add(at, [size[0] * Math.cos(way) * 0.56, 0, size[2] * Math.sin(way) * 0.61]),
				depth: size[2] * 0.46,
				height: size[1] * (0.54 + 0.34 * noise.roll()),
				lean,
				width: size[0] * 0.49
			},
			seed + side
		)
	}
}

// A mast with its yard; gives back the yard's two ends.
export function mast(clay: Clay, foot: Vec3, top: Vec3, options: {isBare: boolean; long: number; width: number}) {
	const across = unit(cross(toward(foot, top), OUT))
	const way = across[0] < 0 ? scaled(across, -1) : across
	clay.beam(foot, top, {shade: 0.97, taper: 0.45, width: options.width})
	const left = add(between(foot, top, 0.8), way, -options.long * 0.43)
	const right = add(between(foot, top, 0.82), way, options.long * 0.57)
	clay.beam(left, right, {shade: 1.2, taper: 0.73, width: options.width * 0.55})
	clay.cord(left, top, 0.021, 0.12)
	clay.cord(right, top, 0.023, 0.24)
	if (!options.isBare) sail(clay, left, right, options.long * 0.48, 0.95)
	clay.cord(left, foot, 0.02, 0.12)
	clay.cord(right, foot, 0.021, 0.3)
	return Tuple.make(left, right)
}

// A stranded hull, `size` long, high and wide.
export function wreck(clay: Clay, at: Vec3, angle: number, size: Vec3, options: {isBare: boolean; tilt: number}) {
	const long = size[0]
	const world = frame(at, angle)
	function spot(x: number, y: number, z: number) {
		return world(x * long, y * size[1] + options.tilt * x * long, z * size[2])
	}
	function hull(t: number, side: number, up: number) {
		return spot(t, -0.91 + 1.91 * up + 0.59 * (t * 2) ** 4, side * (1 - (t * 1.91) ** 2) * (0.19 + 0.81 * up))
	}
	forRange(0, 14, index => {
		const x = index / 14 - 0.5
		const next = Number.increment(index) / 14 - 0.5
		for (const side of [-1, 1]) {
			forRange(0, 3, row => {
				const low = row / 3
				const top = Number.increment(row) / 3
				clay.quad([hull(x, side, top), hull(next, side, top), hull(next, side, low), hull(x, side, low)], {
					patch: [0.01, 0.05, 0.97, 0.48],
					shade: 0.88
				})
			})
			clay.beam(hull(x, side, 1), hull(next, side, 1), {height: 0.11, shade: 1.5, width: 0.14})
			if (index % 2 === 0) {
				clay.beam(hull(x, side, 0.25), add(hull(x, side, 1), [side * 0.17, 0.42, side * 0.14]), {
					height: 0.19,
					shade: 1.1,
					taper: 0.68,
					width: 0.16
				})
			}
		}
		clay.quad([hull(x, -1, 1), hull(next, -1, 1), hull(next, 1, 1), hull(x, 1, 1)])
	})
	const top = spot(0.1, 3.8, 0)
	mast(clay, spot(-0.074, 0.96, 0), top, {isBare: options.isBare, long: long * 0.46, width: size[1] * 0.092})
	for (const end of [-1, 1]) {
		clay.cord(spot(0.49 * end, 1.6, 0), top, 0.031, 0.62)
		clay.beam(spot(0.42 * end, 1.28, 0), spot(0.6 * end, 1.82, 0), {height: 0.21, width: 0.14})
	}
	if (!options.isBare) net(clay, spot(0.46, 1.6, 0.04), spot(0.063, 3.18, 0), size[1] * 1.14)
}

// One rib of the giant carcass; gives back its tip.
export function rib(clay: Clay, at: Vec3, high: number, wide: number, angle: number) {
	const world = frame(at, angle)
	function spot(t: number) {
		return world(wide * (1 - Math.cos(1.48 * t)) - 0.24 * wide * Math.sin(t * Math.PI), high * Math.sin(t * 1.521), 0)
	}
	forRange(0, 12, index => {
		const share = index / 12
		const from = spot(share)
		const to = spot(Number.increment(index) / 12)
		const width = 0.89 - 0.78 * share * share
		clay.beam(from, to, {height: width * 0.84, shade: 1.22, taper: 1 - share * 0.21, upright: OUT, width})
		clay.smear(add(from, OUT, width * 0.45), add(to, OUT, width * 0.45), 0.51)
		if (index % 3 === 0) {
			clay.stroke(from, add(from, [0.21, -clay.dice.within(0.47, 2), 0.24]), {
				end: 0.002,
				radius: 0.08,
				shade: 0.84,
				sides: 3
			})
		}
	})
	return spot(1)
}
