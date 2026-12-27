// Finds what a ray meets in the foundry: triangles in boxes in boxes, all in memory several workers share.
import {Array, Number} from 'effect'

import {WEAR} from './foundry-clay.ts'
import type {Mass} from './foundry-mass.ts'
import {scaled} from './vectors.ts'

import {add} from '#hero/frames.ts'
import {clamp, forRange} from '#rules/math.ts'
import type {Vec3} from '#rules/math.ts'

// How many triangles a box may hold before it is divided.
const LEAF = 4
// What throws no shadow of the sun because it stands too far off.
const SHADELESS = 1
// What no ray meets.
const UNSEEN = 2
// How far off a ray meets what it misses.
const NEVER = 9e9

// Boxes hold their low and high corner; links hold, for a leaf, its first triangle and how many, else the second child and which
// axis minus one divides both. The first child always follows its parent.
export type Tree = {
	readonly boxes: Float32Array
	readonly links: Int32Array
	readonly normals: Float32Array
	readonly order: Int32Array
	readonly shades: Uint8Array
	// A corner of each triangle and the way to both others, in the order of the leaves.
	readonly sides: Float32Array
	readonly wears: Uint8Array
}

function value(list: Float32Array, index: number) {
	return list[index] ?? 0
}

export function vectorAt(list: Float32Array, start: number) {
	return [list[start] ?? 0, list[Number.increment(start)] ?? 0, list[start + 2] ?? 0] satisfies Vec3
}

function floats(length: number) {
	return new Float32Array(new SharedArrayBuffer(length * 4))
}

function shadeOf(wear: number, middle: Vec3) {
	if (wear === WEAR.cinder) return UNSEEN
	return wear === WEAR.river || wear === WEAR.rock || middle[2] < -62 || middle[1] > 17 ? SHADELESS : 0
}

class Box {
	readonly ends = Float32Array.of(9e9, 9e9, 9e9, -9e9, -9e9, -9e9)

	// Takes in a triangle and tells half of its surface.
	grow(bounds: Float32Array, triangle: number) {
		this.ends.forEach((end, side) => {
			const other = bounds[triangle * 6 + side] ?? 0
			this.ends[side] = side < 3 ? Number.min(end, other) : Number.max(end, other)
		})
		const [x, y, z] = add(vectorAt(this.ends, 3), vectorAt(this.ends, 0), -1)
		return x * y + y * z + z * x
	}
}

class Planter {
	readonly boxes: Float32Array
	readonly links: Int32Array
	readonly order: Int32Array
	private readonly bounds: Float32Array
	private readonly middles: Float32Array
	private readonly areas: Float64Array
	private nodes = 0

	constructor(mass: Mass) {
		this.order = new Int32Array(new SharedArrayBuffer(mass.count * 4))
		this.boxes = floats(mass.count * 12)
		this.links = new Int32Array(new SharedArrayBuffer(mass.count * 16))
		this.areas = new Float64Array(mass.count)
		this.middles = new Float32Array(mass.count * 3)
		this.bounds = new Float32Array(mass.count * 6)
		forRange(0, mass.count, triangle => {
			const [a, b, c] = mass.places(triangle)
			this.order[triangle] = triangle
			this.middles.set(scaled(add(add(a, b), c), 1 / 3), triangle * 3)
			for (const axis of [0, 1, 2] as const) {
				this.bounds[triangle * 6 + axis] = Math.fround(Number.min(a[axis], Number.min(b[axis], c[axis])))
				this.bounds[triangle * 6 + axis + 3] = Math.fround(Number.max(a[axis], Number.max(b[axis], c[axis])))
			}
		})
		this.divide(0, mass.count)
	}

	// The axis along which the middles of these triangles lie farthest apart.
	private widest(own: Int32Array) {
		const [x = 0, y = 0, z = 0] = Array.map([0, 1, 2], axis => {
			const ends = own.reduce<readonly [number, number]>(
				(one, triangle) => {
					const [low, high] = one
					const middle = this.middles[triangle * 3 + axis] ?? 0
					return [Number.min(low, middle), Number.max(high, middle)]
				},
				[9e9, -9e9]
			)
			return ends[1] - ends[0]
		})
		if (x > y && x > z) return 0
		return y > z ? 1 : 2
	}

	// Where both halves together have the least surface to be hit.
	private cut(own: Int32Array) {
		const left = new Box()
		own.forEach((triangle, index) => {
			this.areas[index] = left.grow(this.bounds, triangle) * Number.increment(index)
		})
		const right = new Box()
		const best = {area: 9e99, at: 1}
		own.toReversed().forEach((triangle, index) => {
			const at = Number.decrement(own.length - index)
			const area =
				right.grow(this.bounds, triangle) * Number.increment(index) + (this.areas[Number.decrement(at)] ?? 9e99)
			if (at === 0 || area >= best.area) return
			best.area = area
			best.at = at
		})
		return best.at
	}

	private divide(from: number, to: number) {
		const node = this.nodes
		this.nodes += 1
		const own = this.order.subarray(from, to)
		const box = new Box()
		for (const triangle of own) box.grow(this.bounds, triangle)
		this.boxes.set(box.ends, node * 6)
		if (own.length <= LEAF) {
			this.links.set([from, own.length], node * 2)
			return
		}
		const axis = this.widest(own)
		// oxlint-disable-next-line @deslop/lint/no-native-method-call -- In place: it is a part of the whole order.
		own.sort((a, b) => (this.middles[a * 3 + axis] ?? 0) - (this.middles[b * 3 + axis] ?? 0))
		const middle = from + this.cut(own)
		this.divide(from, middle)
		this.links.set([this.nodes, -1 - axis], node * 2)
		this.divide(middle, to)
	}

	get size() {
		return this.nodes
	}
}

export function treeOf(mass: Mass): Tree {
	const planter = new Planter(mass)
	const sides = floats(mass.count * 9)
	const shades = new Uint8Array(new SharedArrayBuffer(mass.count))
	const normals = floats(mass.count * 3)
	const wears = new Uint8Array(new SharedArrayBuffer(mass.count))
	planter.order.forEach((triangle, index) => {
		const [a, b, c] = mass.places(triangle)
		const wear = mass.wear(mass.corner(triangle))
		sides.set([...a, ...add(b, a, -1), ...add(c, a, -1)], index * 9)
		shades[index] = shadeOf(wear, scaled(add(add(a, b), c), 1 / 3))
		normals.set(mass.normal(mass.corner(triangle)), triangle * 3)
		wears[triangle] = wear
	})
	return {boxes: planter.boxes, links: planter.links, normals, order: planter.order, shades, sides, wears}
}

export type LookOptions = {
	// Whether the first thing met is enough.
	readonly isAny?: boolean
	// Whether it asks after the sun, for which far things do not count.
	readonly isSun?: boolean
}

function slope(step: number) {
	return 1 / (step === 0 ? 1e-9 : step)
}

type Sight = {readonly from: Vec3; readonly over: Vec3; readonly shade: number; readonly way: Vec3}

export class Tracer {
	// How far off the last ray met something.
	far = 0
	readonly tree: Tree
	private found = -1
	private readonly stack = new Int32Array(128)

	constructor(tree: Tree) {
		this.tree = tree
	}

	// The triangle it meets first, or -1.
	ray(from: Vec3, way: Vec3, far: number, look: LookOptions = {}) {
		const over: Vec3 = [slope(way[0]), slope(way[1]), slope(way[2])]
		const sight = {from, over, shade: look.isSun === true ? 0 : SHADELESS, way}
		const at = {depth: 1}
		this.far = far
		this.found = -1
		this.stack[0] = 0
		while (at.depth > 0 && !(look.isAny === true && this.found >= 0)) {
			at.depth -= 1
			const node = this.stack[at.depth] ?? 0
			if (this.isMet(node, from, over)) at.depth += this.visit(node, at.depth, sight)
		}
		return this.found
	}

	// Looks into a box, and says how many boxes within it are still to be looked into.
	private visit(node: number, depth: number, sight: Sight) {
		const first = this.tree.links[node * 2] ?? 0
		const count = this.tree.links[Number.increment(node * 2)] ?? 0
		if (count < 0) {
			// The nearer half last, so it is looked at first.
			const isBackward = (sight.over[-1 - count] ?? 0) < 0
			this.stack[depth] = isBackward ? Number.increment(node) : first
			this.stack[Number.increment(depth)] = isBackward ? first : Number.increment(node)
			return 2
		}
		const hit = this.leaf(sight.from, sight.way, first, first + count, sight.shade)
		if (hit >= 0) this.found = this.tree.order[hit] ?? -1
		return 0
	}

	// Numbers one by one from here on: rays ask this hundreds of millions of times.
	private isMet(node: number, from: Vec3, over: Vec3) {
		const box = node * 6
		// Which end of the box the ray comes to first, along each axis.
		const left = over[0] < 0 ? 3 : 0
		const low = over[1] < 0 ? 4 : 1
		const back = over[2] < 0 ? 5 : 2
		const enterX = (value(this.tree.boxes, box + left) - from[0]) * over[0]
		const enterY = (value(this.tree.boxes, box + low) - from[1]) * over[1]
		const enterZ = (value(this.tree.boxes, box + back) - from[2]) * over[2]
		if (enterX > this.far || enterY > this.far || enterZ > this.far) return false
		const leaveX = (value(this.tree.boxes, box + 3 - left) - from[0]) * over[0]
		const leaveY = (value(this.tree.boxes, box + 5 - low) - from[1]) * over[1]
		const leaveZ = (value(this.tree.boxes, box + 7 - back) - from[2]) * over[2]
		if (leaveX < 0 || leaveY < 0 || leaveZ < 0) return false
		if (enterX > leaveY || enterX > leaveZ || enterY > leaveX) return false
		return enterY <= leaveZ && enterZ <= leaveX && enterZ <= leaveY
	}

	// The nearest triangle of a leaf, less those with a higher shade.
	private leaf(from: Vec3, way: Vec3, first: number, end: number, shade: number) {
		const at = {found: -1, index: first}
		while (at.index < end) {
			if ((this.tree.shades[at.index] ?? 0) <= shade) {
				const far = this.distance(from, way, at.index * 9)
				if (far > 1e-4 && far < this.far) {
					this.far = far
					at.found = at.index
				}
			}
			at.index += 1
		}
		return at.found
	}

	// How far off a ray meets a triangle.
	private distance(from: Vec3, way: Vec3, own: number) {
		const ux = value(this.tree.sides, own + 3)
		const uy = value(this.tree.sides, own + 4)
		const uz = value(this.tree.sides, own + 5)
		const wx = value(this.tree.sides, own + 6)
		const wy = value(this.tree.sides, own + 7)
		const wz = value(this.tree.sides, own + 8)
		const px = way[1] * wz - way[2] * wy
		const py = way[2] * wx - way[0] * wz
		const pz = way[0] * wy - way[1] * wx
		const whole = ux * px + uy * py + uz * pz
		if (Math.abs(whole) < 1e-12) return NEVER
		const sx = from[0] - value(this.tree.sides, own)
		const sy = from[1] - value(this.tree.sides, Number.increment(own))
		const sz = from[2] - value(this.tree.sides, own + 2)
		const u = (sx * px + sy * py + sz * pz) / whole
		if (u !== clamp(u)) return NEVER
		const qx = sy * uz - sz * uy
		const qy = sz * ux - sx * uz
		const qz = sx * uy - sy * ux
		const v = (way[0] * qx + way[1] * qy + way[2] * qz) / whole
		return v < 0 || u + v > 1 ? NEVER : (wx * qx + wy * qy + wz * qz) / whole
	}
}
