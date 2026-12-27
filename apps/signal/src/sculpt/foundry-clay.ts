// What the foundry is made with before it is lit: faces with a normal and a wear, each with corners of its own.
import {Array, Number} from 'effect'

import {Numbers} from './numbers.ts'
import {RIGHT, frame, scaled} from './vectors.ts'
import type {Dice} from './vectors.ts'

import {UP, add, cross, unit} from '#hero/frames.ts'
import {between, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// What a face is made of. From 10 to 40 it wears a picture of its own: 10 and the number of that picture. A footing is brick on
// its sides and rock on top, a flag is brick on its sides and road on top.
export const WEAR = {
	brick: 1,
	cinder: 99,
	clinker: 15,
	flag: 97,
	footing: 98,
	gate: 18,
	gatefront: 19,
	glow: 8,
	iron: 2,
	kerb: 4,
	pot: 14,
	recess: 24,
	river: 6,
	road: 0,
	rock: 3,
	shutters: 33,
	timber: 5
} as const
// The picture of the first of the four house fronts, of the one with kilns, and of both cloths.
export const FRONT = 22
export const KILN = 32
export const CLOTH = {long: 30, short: 31} as const

// Numbers a corner takes: its place, its normal, its wear and where it lies on its picture.
export const STRIDE = 9

export type Corners = readonly [Vec3, Vec3, Vec3] | readonly [Vec3, Vec3, Vec3, Vec3]
export type Spot = readonly [number, number]
export type Spots = readonly [Spot, Spot, Spot, Spot]
export type Rounded = (index: number) => Vec3

export const WHOLE: Spots = [
	[0, 0],
	[1, 0],
	[1, 1],
	[0, 1]
]

function squareAt(at: Vec3, u: Vec3, v: Vec3) {
	const corners = [
		add(add(at, u, -1), v, -1),
		add(add(at, u), v, -1),
		add(add(at, u), v),
		add(add(at, u, -1), v)
	] as const
	return (index: number) => corners[index % 4] ?? at
}

// Rolls for shades nobody sees any more: without them every later stone would lie elsewhere.
export function skip(dice: Dice, count: number) {
	forRange(0, count, () => {
		dice.roll()
	})
}

export class Clay {
	readonly corners = new Numbers()
	readonly triangles = new Numbers()

	get count() {
		return this.corners.length / STRIDE
	}

	put(corners: Corners, normal: Vec3, wear: number, spots: Spots = WHOLE) {
		const first = this.count
		const slab = normal[1] > 0.5 ? WEAR.road : WEAR.brick
		const own = wear === WEAR.flag ? slab : wear
		Array.forEach(corners, (corner, index) => {
			this.corners.add(...corner, ...normal, own, ...(spots[index] ?? spots[0]))
		})
		this.triangles.add(first, Number.increment(first), first + 2)
		if (corners.length === 4) this.triangles.add(first, first + 2, first + 3)
	}

	face(corners: Corners, wear: number) {
		this.put(corners, unit(cross(add(corners[1], corners[0], -1), add(corners[2], corners[0], -1))), wear)
	}

	// The wall between two rings of as many corners.
	wall(count: number, from: Rounded, to: Rounded, wear: number) {
		forRange(0, count, index => {
			const next = Number.increment(index) % count
			this.face([from(index), from(next), to(next), to(index)], wear)
		})
	}

	private block(from: Rounded, to: Rounded, wear: number) {
		this.wall(4, from, to, wear)
		this.face([to(0), to(1), to(2), to(3)], wear)
		this.face([from(3), from(2), from(1), from(0)], wear)
	}

	box(at: Vec3, size: Vec3, wear: number, angle = 0) {
		const cos = Math.cos(angle)
		const sin = Math.sin(angle)
		const across: Vec3 = [(cos * size[0]) / 2, 0, (-sin * size[0]) / 2]
		const deep: Vec3 = [(sin * size[2]) / 2, 0, (cos * size[2]) / 2]
		const up: Vec3 = [0, size[1] / 2, 0]
		this.block(squareAt(add(at, deep, -1), across, up), squareAt(add(at, deep), across, up), wear)
	}

	beam(from: Vec3, to: Vec3, width: number, height: number, wear: number) {
		const along = add(to, from, -1)
		const across = unit(cross(Math.abs(along[1]) < 0.98 * Math.hypot(...along) ? UP : RIGHT, along))
		const over = scaled(unit(cross(along, across)), height / 2)
		const middle = between(from, to, 0.5)
		const half = scaled(along, 0.5)
		const side = scaled(across, width / 2)
		this.block(squareAt(add(middle, half, -1), side, over), squareAt(add(middle, half), side, over), wear)
	}

	// A short round post that stands upright.
	stub(at: Vec3, height: number, foot: number, top: number, sides: number, wear: number) {
		const to = add(at, UP, height)
		const along = add(to, at, -1)
		const across = unit(cross(RIGHT, along))
		const over = unit(cross(along, across))
		function ring(middle: Vec3, radius: number) {
			return (index: number) => {
				const angle = (2 * Math.PI * index) / sides
				return add(add(middle, across, radius * Math.cos(angle)), over, radius * Math.sin(angle))
			}
		}
		const low = ring(at, foot)
		const high = ring(to, top)
		if (sides === 4) {
			this.block(low, high, wear)
			return
		}
		this.wall(sides, low, high, wear)
		forRange(1, Number.decrement(sides), index => {
			this.face([low(0), low(Number.increment(index)), low(index)], wear)
			this.face([high(0), high(index), high(Number.increment(index))], wear)
		})
	}

	// The round part of an arch in the wall across `at`, from foot to foot.
	vault(
		at: Vec3,
		angle: number,
		size: {readonly deep: number; readonly high: number; readonly thick: number; readonly wide: number},
		parts: number,
		wear: number
	) {
		const spot = frame(at, angle)
		const radius = size.wide / 2
		const spring = size.high - radius
		for (const side of [-1, 1]) {
			this.box(spot(side * (radius + size.thick * 0.5), spring * 0.5), [size.thick, spring, size.deep], wear, angle)
		}
		function slice(part: number) {
			const turn = (Math.PI * part) / parts
			function corner(reach: number, depth: number) {
				return spot(reach * Math.cos(turn), spring + reach * Math.sin(turn), depth)
			}
			const corners = [
				corner(radius, -size.deep / 2),
				corner(radius, size.deep / 2),
				corner(radius + size.thick, size.deep / 2),
				corner(radius + size.thick, -size.deep / 2)
			] as const
			return (index: number) => corners[index % 4] ?? at
		}
		forRange(0, parts, part => {
			this.wall(4, slice(part), slice(Number.increment(part)), wear)
		})
	}
}
